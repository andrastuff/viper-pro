import fs from "node:fs/promises";
import path from "node:path";

/**
 * PLAN 12.4: screenshot tools return an image block so a multimodal model sees the page directly. The host-side vision
 * description (browser_session_screenshot) stays in the result as the fallback for text-only models; the engine keeps
 * only the most recent images in context and replaces older ones with a note.
 *
 * The block is the small JPEG preview written next to the PNG (previewPath), never the PNG itself: the engine stores a
 * tool result in one row whose content is limited to 256 KB (viper_engine.messages / tool_calls CHECK). A normal page
 * PNG (~350 KB as base64) broke that insert, the run crashed and was recovered as "no confirmed outcome", so every
 * real screenshot failed. The PNG stays the user's file (download / chat preview).
 */
const SCREENSHOT_TOOLS = new Set(["browser_screenshot", "browser_session_screenshot", "computer_use"]);
/** Raw bytes; base64 grows ~4/3: 150 KB -> ~200 KB, under the 256 KB row limit with room for the text parts. */
export const MAX_ATTACHED_IMAGE_BYTES = 150_000;

type ImageBlock = { type: "image"; data: string; mimeType: "image/jpeg" };
export interface AttachedImage { readonly blocks: readonly ImageBlock[]; readonly note?: string }

/** Where the model-sized JPEG of a screenshot lives (written by the screenshot tools). */
export const previewPath = (pngPath: string) => pngPath.replace(/\.png$/i, ".preview.jpg");

export async function screenshotImage(tool: string, result: unknown, root?: string): Promise<AttachedImage> {
  if (!SCREENSHOT_TOOLS.has(tool) || !result || typeof result !== "object" || !("path" in result)) return { blocks: [] };
  const file = String(result.path);
  if (!file.toLowerCase().endsWith(".png")) return { blocks: [] };
  const preview = path.resolve(root ?? process.cwd(), previewPath(file));
  const stat = await fs.stat(preview).catch(() => undefined);
  if (!stat?.isFile()) return { blocks: [], note: "No image preview could be attached; rely on the description or ask the user to look at the screenshot." };
  if (stat.size > MAX_ATTACHED_IMAGE_BYTES) {
    return { blocks: [], note: "Screenshot is too large to attach as an image; use a selector, or rely on the description." };
  }
  return { blocks: [{ type: "image", data: (await fs.readFile(preview)).toString("base64"), mimeType: "image/jpeg" }] };
}
