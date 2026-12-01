/** Inspect only the standardized OAuth error code; never retain the provider's description. */
export async function rejectedRefresh(response: Response): Promise<boolean> {
  if (response.status !== 400 || !response.body) return false;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 8192) return false;
      chunks.push(part.value);
    }
    const data: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return !!data && typeof data === "object" && "error" in data && data.error === "invalid_grant";
  } catch { return false; }
  finally { await reader.cancel().catch(() => undefined); }
}
