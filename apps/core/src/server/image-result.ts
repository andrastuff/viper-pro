import fs from "node:fs/promises";
import path from "node:path";

/**
 * PLAN 12.4: screenshot tools return the PNG itself as an MCP image block, so a multimodal model sees the page directly.
 * The host-side vision description (browser_session_screenshot) stays in the result as the fallback for text-only
 * models; the engine keeps only the most recent images in context and replaces older ones with a note.
 */
const SCREENSHOT_TOOLS = new Set(["browser_screenshot", "browser_session_screenshot"]);
/** Raw PNG bytes; base64 grows ~4/3, which stays under the engine's 5 MB per-image ceiling. */
export const MAX_ATTACHED_IMAGE_BYTES = 3_500_000;

type ImageBlock = { type: "image"; data: string; mimeType: "image/png" };
export interface AttachedImage { readonly blocks: readonly ImageBlock[]; readonly note?: string }

export async function screenshotImage(tool: string, result: unknown, root?: string): Promise<AttachedImage> {
  if (!SCREENSHOT_TOOLS.has(tool) || !result || typeof result !== "object" || !("path" in result)) return { blocks: [] };
  const file = String(result.path);
  if (!file.toLowerCase().endsWith(".png")) return { blocks: [] };
  const absolute = path.resolve(root ?? process.cwd(), file);
  const stat = await fs.stat(absolute).catch(() => undefined);
  if (!stat?.isFile()) return { blocks: [] };
  if (stat.size > MAX_ATTACHED_IMAGE_BYTES) {
    return { blocks: [], note: "Screenshot is too large to attach as an image; use a selector or fullPage=false, or rely on the description." };
  }
  return { blocks: [{ type: "image", data: (await fs.readFile(absolute)).toString("base64"), mimeType: "image/png" }] };
}
