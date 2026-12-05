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
const SCREENSHOT_TOOLS = new Set(["browser_screenshot", "browser_session_screenshot", "computer_use", "os_image_read"]);
/** Raw bytes; base64 grows ~4/3: 150 KB -> ~200 KB, under the 256 KB row limit with room for the text parts. */
export const MAX_ATTACHED_IMAGE_BYTES = 150_000;

type ImageBlock = { type: "image"; data: string; mimeType: "image/jpeg" };
export interface AttachedImage { readonly blocks: readonly ImageBlock[]; readonly note?: string }

/** Where the model-sized JPEG of a screenshot lives (written by the screenshot tools). */
export const previewPath = (pngPath: string) => pngPath.replace(/\.png$/i, ".preview.jpg");

/** The preview file a tool result points at, relative to the workspace; undefined when the result carries no image. */
function previewOf(tool: string, result: unknown): string | undefined {
  if (!SCREENSHOT_TOOLS.has(tool) || !result || typeof result !== "object") return undefined;
  // os_image_read (single or montage) names its own JPEG preview; screenshots derive it from the PNG.
  const named = "preview" in result ? result.preview : undefined;
  if (typeof named === "string" && named.toLowerCase().endsWith(".preview.jpg")) return named;
  if (!("path" in result)) return undefined;
  const file = String(result.path);
  return file.toLowerCase().endsWith(".png") ? previewPath(file) : undefined;
}

export async function screenshotImage(tool: string, result: unknown, root?: string): Promise<AttachedImage> {
  const relative = previewOf(tool, result);
  if (relative === undefined) return { blocks: [] };
  const preview = path.resolve(root ?? process.cwd(), relative);
  const stat = await fs.stat(preview).catch(() => undefined);
  if (!stat?.isFile()) return { blocks: [], note: "No image preview could be attached; rely on the description or ask the user to look at the screenshot." };
  if (stat.size > MAX_ATTACHED_IMAGE_BYTES) {
    return { blocks: [], note: "Screenshot is too large to attach as an image; use a selector, or rely on the description." };
  }
  return { blocks: [{ type: "image", data: (await fs.readFile(preview)).toString("base64"), mimeType: "image/jpeg" }] };
}
