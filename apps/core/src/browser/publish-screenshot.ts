import fs from "node:fs/promises";
import path from "node:path";
import { appRoot } from "../config/app-root.js";
import { previewPath } from "../server/image-result.js";

/**
 * Makes a browser screenshot downloadable so the chat can show it (BrowserScreenshotView).
 *
 * Downloads are only published from the active workspace's output/ folder. browser_screenshot already writes there
 * (path relative to the workspace), but browser_session_screenshot writes to the app root's output/browser (path
 * relative to the app root); when the conversation's workspace is another folder the publish failed, the failure was
 * swallowed and the chat waited forever on "Preparing screenshot...". Such a file is now copied into the workspace's
 * output/browser first, and a failure is reported in the result (downloadError) instead of hidden.
 */
export const SCREENSHOT_TOOLS = new Set(["browser_screenshot", "browser_session_screenshot", "computer_use"]);
type Publisher = (relPath: string) => Promise<unknown>;

export async function withPublishedScreenshot(name: string, result: unknown, publish: Publisher | undefined, workspaceRoot: string | undefined) {
  if (!publish || !SCREENSHOT_TOOLS.has(name) || !result || typeof result !== "object" || !("path" in result)) return result;
  const record = result as Record<string, unknown>;
  const root = path.resolve(workspaceRoot ?? appRoot());
  try {
    const source = path.resolve(name === "browser_session_screenshot" ? appRoot() : root, String(record.path));
    const rel = await insideOutput(source, root);
    return { ...record, path: rel, downloads: [await publish(rel)] };
  } catch (error) {
    console.error(JSON.stringify({ event: "viper_screenshot_publish_failed", tool: name, error: error instanceof Error ? error.message : String(error) }));
    return { ...record, downloadError: "The screenshot was taken but could not be made viewable." };
  }
}

/** Workspace-relative path under output/, copying the file there when it was written elsewhere. */
async function insideOutput(source: string, root: string): Promise<string> {
  const output = path.join(root, "output");
  const relative = path.relative(output, source);
  if (!relative.startsWith("..") && !path.isAbsolute(relative)) return path.relative(root, source).replace(/\\/g, "/");
  const target = path.join(output, "browser", path.basename(source));
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.copyFile(source, target);
  await fs.copyFile(previewPath(source), previewPath(target)).catch(() => undefined); // the model-sized JPEG, if any
  return path.relative(root, target).replace(/\\/g, "/");
}
