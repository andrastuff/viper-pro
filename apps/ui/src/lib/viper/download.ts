import { readBrowserToken } from "@/lib/auth/session";
import { isDownloadUrl } from "@/lib/chat/downloads";

export type DownloadFailure = "login" | "expired" | "missing" | "network" | "invalid";

export class DownloadError extends Error {
  constructor(readonly reason: DownloadFailure, readonly status = 0) {
    super(`Download failed: ${reason}`);
    this.name = "DownloadError";
  }
}

export interface DownloadOptions {
  readonly baseUrl?: string;
  readonly getToken?: () => string | null;
  readonly fetch?: typeof fetch;
}

function failureFor(status: number): DownloadFailure {
  if (status === 401 || status === 403) return "login";
  if (status === 410) return "expired";
  if (status === 404) return "missing";
  return "network";
}

/**
 * Fetches a Pro artifact with the user's Bearer token (never in the URL) through the same-origin `/viper-api` rewrite.
 * Only `/files/...` URLs are accepted, so a model-provided value cannot send the token anywhere else.
 */
export async function fetchArtifact(downloadUrl: string, options: DownloadOptions = {}): Promise<Blob> {
  if (!isDownloadUrl(downloadUrl)) throw new DownloadError("invalid");
  const base = (options.baseUrl ?? process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api").replace(/\/$/, "");
  const token = (options.getToken ?? readBrowserToken)();
  if (!token) throw new DownloadError("login", 401);
  let response: Response;
  try {
    response = await (options.fetch ?? fetch)(`${base}${downloadUrl}`, {
      headers: { Authorization: `Bearer ${token}` }, cache: "no-store", credentials: "same-origin",
    });
  } catch {
    throw new DownloadError("network");
  }
  if (!response.ok) throw new DownloadError(failureFor(response.status), response.status);
  return response.blob();
}

/** Saves the blob with the original file name (browser only). */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Opens a previewable blob (pdf/image/media) in a new tab; the blob keeps its server-declared type. */
export function previewBlob(blob: Blob): void {
  const url = URL.createObjectURL(blob);
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 300_000);
}
