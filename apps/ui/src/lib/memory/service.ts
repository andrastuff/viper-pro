import { readBrowserToken } from "@/lib/auth/session";
import { createViperClient, isViperApiError } from "@/lib/viper/client";
import type { MemoryLabels } from "./labels";

export function browserMemory() {
  const token = readBrowserToken();
  const api = createViperClient({ baseUrl: process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api", getToken: () => token });
  return {
    api: api.memory,
    current: () => token === readBrowserToken(),
  };
}
export function memoryError(error: unknown, labels: MemoryLabels) {
  if (!isViperApiError(error)) return labels.error;
  if (error.status === 401 || error.status === 403) return labels.auth;
  if (error.status === 404) return labels.unavailable;
  if (error.status === 409) return labels.conflict;
  if (error.status === 400) return labels.invalid;
  return labels.error;
}
export function validMemory(text: string) {
  return text.trim().length > 0 && new TextEncoder().encode(text.trim()).byteLength <= 8192;
}
