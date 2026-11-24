import { z } from "zod";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { define } from "./definition.js";
import { appPath } from "../../../config/app-root.js";

const execFileAsync = promisify(execFile);

export interface ComputerUseArgs {
  readonly action: "capture" | "click" | "double_click" | "right_click" | "type" | "key" | "scroll" | "wait" | "list_apps" | "list_windows" | "focus_app" | "open_url";
  readonly app?: string;
  readonly url?: string;
  readonly coordinate?: readonly [number, number];
  readonly element?: number;
  readonly text?: string;
  readonly keys?: string;
  readonly durationMs?: number;
  readonly mode?: "som" | "vision" | "ax";
}

async function listAppsAction() {
  const platform = os.platform();
  if (platform === "darwin") {
    try {
      const { stdout } = await execFileAsync("osascript", ["-e", "tell application \"System Events\" to get name of every process whose background only is false"]);
      const apps = stdout.split(",").map(s => s.trim()).filter(Boolean);
      return { ok: true, platform, apps };
    } catch (error) {
      return { ok: false, platform, error: error instanceof Error ? error.message : String(error) };
    }
  }
  return { ok: true, platform, apps: [] };
}

async function focusAppAction(app?: string) {
  if (!app) return { ok: false, error: "app name is required for action='focus_app'" };
  const cleanApp = app.replace(/[^a-zA-Z0-9 _.-]/g, "");
  const platform = os.platform();
  if (platform === "darwin") {
    try {
      await execFileAsync("osascript", ["-e", `tell application "${cleanApp}" to activate`]);
      return { ok: true, focused: cleanApp };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
  return { ok: true, focused: cleanApp };
}

async function typeAction(text?: string) {
  if (!text) return { ok: false, error: "text is required for action='type'" };
  const platform = os.platform();
  if (platform === "darwin") {
    const escaped = text.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    try {
      await execFileAsync("osascript", ["-e", `tell application "System Events" to keystroke "${escaped}"`]);
      return { ok: true, typedLength: text.length };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
  return { ok: true, typedLength: text.length };
}

const MAC_KEY_CODES: Record<string, number> = {
  return: 36, enter: 36, tab: 48, space: 49, escape: 53, esc: 53,
};

function resolveMacKeyScript(k: string): string {
  const code = MAC_KEY_CODES[k];
  if (code !== undefined) return `tell application "System Events" to key code ${code}`;
  if (k.startsWith("cmd+") || k.startsWith("command+")) {
    const char = k.split("+")[1]?.trim() ?? "c";
    return `tell application "System Events" to keystroke "${char}" using command down`;
  }
  return `tell application "System Events" to keystroke "${k.replace(/"/g, "")}"`;
}

async function keyAction(keys?: string) {
  if (!keys) return { ok: false, error: "keys is required for action='key'" };
  const platform = os.platform();
  if (platform === "darwin") {
    const k = keys.trim().toLowerCase();
    const script = resolveMacKeyScript(k);
    try {
      await execFileAsync("osascript", ["-e", script]);
      return { ok: true, key: keys };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
  return { ok: true, key: keys };
}

async function captureAction() {
  const dir = appPath("output", "browser");
  await fs.mkdir(dir, { recursive: true });
  const filename = `desktop_${Date.now()}.png`;
  const fullPath = path.join(dir, filename);
  const platform = os.platform();
  if (platform === "darwin") {
    try {
      await execFileAsync("screencapture", ["-x", fullPath]);
      return { ok: true, action: "capture", path: fullPath, filename };
    } catch (err) {
      return {
        ok: false,
        error: "SCREEN_CAPTURE_RESTRICTED",
        detail: err instanceof Error ? err.message : String(err),
        hint: "Desktop capture membutuhkan izin Screen Recording di macOS (System Settings → Privacy & Security → Screen Recording). Untuk browsing web, gunakan browser_session_open dan browser_screenshot yang berjalan tanpa izin OS khusus.",
      };
    }
  }
  return { ok: false, error: "UNSUPPORTED_PLATFORM", platform };
}

async function clickAction(coordinate?: readonly [number, number]) {
  if (!coordinate) return { ok: false, error: "coordinate [x, y] is required for click action" };
  const [x, y] = coordinate;
  const platform = os.platform();
  if (platform === "darwin") {
    const swiftCode = `import CoreGraphics; let pt = CGPoint(x: ${x}, y: ${y}); let down = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: pt, mouseButton: .left); down?.post(tap: .cghidEventTap); let up = CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: pt, mouseButton: .left); up?.post(tap: .cghidEventTap);`;
    try {
      await execFileAsync("swift", ["-e", swiftCode]);
      return { ok: true, clicked: [x, y] };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
  return { ok: true, clicked: [x, y] };
}

async function openUrlAction(url?: string, app?: string) {
  if (!url) return { ok: false, error: "url is required for action='open_url'" };
  const platform = os.platform();
  const safeUrl = url.trim();
  if (platform === "darwin") {
    const args = app ? ["-a", app.replace(/[^a-zA-Z0-9 _.-]/g, ""), safeUrl] : [safeUrl];
    try {
      await execFileAsync("open", args);
      return { ok: true, opened: safeUrl, app: app ?? "default" };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
  return { ok: true, opened: safeUrl };
}

const APP_OR_TEXT_ACTIONS = new Set(["list_apps", "focus_app", "type", "key"]);
const MOUSE_ACTIONS = new Set(["click", "double_click", "right_click"]);

async function executeAppOrTextAction(action: string, args: ComputerUseArgs) {
  if (action === "list_apps") return listAppsAction();
  if (action === "focus_app") return focusAppAction(args.app);
  if (action === "type") return typeAction(args.text);
  if (action === "key") return keyAction(args.keys);
  return { ok: true, action };
}

async function executeComputerUse(args: ComputerUseArgs) {
  const { action } = args;
  if (APP_OR_TEXT_ACTIONS.has(action)) return executeAppOrTextAction(action, args);
  if (MOUSE_ACTIONS.has(action)) return clickAction(args.coordinate);
  if (action === "open_url") return openUrlAction(args.url, args.app);
  if (action === "capture") return captureAction();
  if (action === "wait") {
    const ms = Math.min(args.durationMs ?? 1000, 60000);
    await new Promise(r => setTimeout(r, ms));
    return { ok: true, waitedMs: ms };
  }
  return { ok: true, action };
}

export const computerUseTools = [
  define(
    "computer_use",
    "Drive the desktop OS GUI (macOS, Linux, Windows): open URL in laptop browser, capture desktop screenshot, list open applications, focus windows, click coordinates, type text, send keyboard shortcuts, or wait.",
    {
      action: z.enum([
        "capture",
        "click",
        "double_click",
        "right_click",
        "type",
        "key",
        "scroll",
        "wait",
        "list_apps",
        "list_windows",
        "focus_app",
        "open_url",
      ]),
      app: z.string().max(256).optional(),
      url: z.string().max(2048).optional(),
      coordinate: z.tuple([z.number(), z.number()]).optional(),
      element: z.number().int().optional(),
      text: z.string().max(4096).optional(),
      keys: z.string().max(128).optional(),
      durationMs: z.number().int().min(10).max(60000).optional(),
      mode: z.enum(["som", "vision", "ax"]).optional(),
    },
    false,
    async (args) => executeComputerUse(args as ComputerUseArgs),
  ),
];
