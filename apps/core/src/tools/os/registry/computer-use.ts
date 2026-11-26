import { z } from "zod";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { define } from "./definition.js";
import { appPath } from "../../../config/app-root.js";
import { winCapture, winClick, winFocusApp, winKey, winListApps, winScroll, winType } from "../windows-desktop.js";

const execFileAsync = promisify(execFile);

export interface ComputerUseArgs {
  readonly action: "capture" | "click" | "double_click" | "right_click" | "type" | "key" | "scroll" | "wait" | "list_apps" | "list_windows" | "focus_app" | "open_url";
  readonly app?: string;
  readonly url?: string;
  readonly coordinate?: readonly [number, number];
  readonly element?: number;
  readonly text?: string;
  readonly keys?: string;
  readonly deltaY?: number;
  readonly durationMs?: number;
  readonly mode?: "som" | "vision" | "ax";
}

const unsupported = (platform: string, action: string) => ({
  ok: false, error: "UNSUPPORTED_PLATFORM", platform, action,
  hint: "Desktop GUI automation supports Windows (win32) and macOS (darwin). Use browser_session_open and browser_action for cross-platform web automation.",
});

async function listAppsAction() {
  const platform = os.platform();
  if (platform === "win32") return winListApps();
  if (platform !== "darwin") return unsupported(platform, "list_apps");
  try {
    const { stdout } = await execFileAsync("osascript", ["-e", 'tell application "System Events" to get name of every process whose background only is false']);
    return { ok: true, platform, apps: stdout.split(",").map(s => s.trim()).filter(Boolean) };
  } catch (error) {
    return { ok: false, platform, error: error instanceof Error ? error.message : String(error) };
  }
}

async function focusAppAction(app?: string) {
  if (!app) return { ok: false, error: "app name is required for action='focus_app'" };
  const platform = os.platform();
  if (platform === "win32") return winFocusApp(app);
  if (platform !== "darwin") return unsupported(platform, "focus_app");
  const cleanApp = app.replace(/[^a-zA-Z0-9 _.-]/g, "");
  try {
    await execFileAsync("osascript", ["-e", `tell application "${cleanApp}" to activate`]);
    return { ok: true, focused: cleanApp };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

async function typeAction(text?: string) {
  if (!text) return { ok: false, error: "text is required for action='type'" };
  const platform = os.platform();
  if (platform === "win32") return winType(text);
  if (platform !== "darwin") return unsupported(platform, "type");
  const escaped = text.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  try {
    await execFileAsync("osascript", ["-e", `tell application "System Events" to keystroke "${escaped}"`]);
    return { ok: true, typedLength: text.length };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

const MAC_KEY_CODES: Record<string, number> = { return: 36, enter: 36, tab: 48, space: 49, escape: 53, esc: 53 };

function resolveMacKeyScript(k: string): string {
  const code = MAC_KEY_CODES[k];
  if (code !== undefined) return `tell application "System Events" to key code ${code}`;
  if (k.startsWith("cmd+") || k.startsWith("command+")) {
    const char = (k.split("+")[1]?.trim() ?? "c").replace(/[^a-z0-9]/gi, "").slice(0, 1) || "c";
    return `tell application "System Events" to keystroke "${char}" using command down`;
  }
  return `tell application "System Events" to keystroke "${k.replace(/["\\]/g, "")}"`;
}

async function keyAction(keys?: string) {
  if (!keys) return { ok: false, error: "keys is required for action='key'" };
  const platform = os.platform();
  if (platform === "win32") return winKey(keys);
  if (platform !== "darwin") return unsupported(platform, "key");
  try {
    await execFileAsync("osascript", ["-e", resolveMacKeyScript(keys.trim().toLowerCase())]);
    return { ok: true, key: keys };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

async function captureAction() {
  const platform = os.platform();
  if (platform === "win32") return winCapture();
  if (platform !== "darwin") return unsupported(platform, "capture");
  const dir = appPath("output", "browser");
  await fs.mkdir(dir, { recursive: true });
  const filename = `desktop_${Date.now()}.png`;
  const fullPath = path.join(dir, filename);
  try {
    await execFileAsync("screencapture", ["-x", fullPath]);
    return { ok: true, action: "capture", path: fullPath, filename };
  } catch (err) {
    return {
      ok: false, error: "SCREEN_CAPTURE_RESTRICTED",
      detail: err instanceof Error ? err.message : String(err),
      hint: "Desktop capture membutuhkan izin Screen Recording di macOS. Untuk browsing web, gunakan browser_session_open dan browser_screenshot.",
    };
  }
}

async function clickAction(coordinate?: readonly [number, number], kind: "click" | "double_click" | "right_click" = "click") {
  if (!coordinate) return { ok: false, error: `coordinate [x, y] is required for ${kind} action` };
  const [x, y] = coordinate;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, error: "coordinate values must be finite numbers" };
  const platform = os.platform();
  if (platform === "win32") return winClick(x, y, kind);
  if (platform !== "darwin") return unsupported(platform, kind);
  const swiftCode = `import CoreGraphics; let pt = CGPoint(x: ${x}, y: ${y}); let down = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: pt, mouseButton: .left); down?.post(tap: .cghidEventTap); let up = CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: pt, mouseButton: .left); up?.post(tap: .cghidEventTap);`;
  try {
    await execFileAsync("swift", ["-e", swiftCode]);
    return { ok: true, clicked: [x, y] };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function scrollAction(deltaY = -240, coordinate?: readonly [number, number]) {
  const platform = os.platform();
  if (platform === "win32") return winScroll(deltaY, coordinate);
  return unsupported(platform, "scroll");
}

function validateHttpUrl(raw?: string): URL | { error: string } {
  if (!raw?.trim()) return { error: "url is required for action='open_url'" };
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return { error: "Only http and https URLs are permitted" };
    return parsed;
  } catch {
    return { error: "Invalid URL" };
  }
}

async function openUrlAction(url?: string, app?: string) {
  const validated = validateHttpUrl(url);
  if ("error" in validated) return { ok: false, error: validated.error };
  const safeUrl = validated.toString();
  const platform = os.platform();
  try {
    if (platform === "darwin") {
      const args = app ? ["-a", app.replace(/[^a-zA-Z0-9 _.-]/g, ""), safeUrl] : [safeUrl];
      await execFileAsync("open", args);
      return { ok: true, opened: safeUrl, app: app ?? "default" };
    }
    if (platform === "win32") {
      await execFileAsync("rundll32.exe", ["url.dll,FileProtocolHandler", safeUrl]);
      return { ok: true, opened: safeUrl, app: "default" };
    }
    if (platform === "linux") {
      await execFileAsync("xdg-open", [safeUrl]);
      return { ok: true, opened: safeUrl, app: "default" };
    }
    return unsupported(platform, "open_url");
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function waitAction(durationMs?: number) {
  const ms = Math.min(Math.max(durationMs ?? 1000, 10), 60000);
  await new Promise(r => setTimeout(r, ms));
  return { ok: true, waitedMs: ms };
}

const ACTION_HANDLERS: Partial<Record<ComputerUseArgs["action"], (args: ComputerUseArgs) => Promise<Record<string, unknown>>>> = {
  list_apps: () => listAppsAction(),
  list_windows: () => listAppsAction(),
  focus_app: args => focusAppAction(args.app),
  type: args => typeAction(args.text),
  key: args => keyAction(args.keys),
  click: args => clickAction(args.coordinate, "click"),
  double_click: args => clickAction(args.coordinate, "double_click"),
  right_click: args => clickAction(args.coordinate, "right_click"),
  scroll: args => scrollAction(args.deltaY, args.coordinate),
  open_url: args => openUrlAction(args.url, args.app),
  capture: () => captureAction(),
  wait: args => waitAction(args.durationMs),
};

export async function executeComputerUse(args: ComputerUseArgs) {
  const handler = ACTION_HANDLERS[args.action];
  return handler ? handler(args) : { ok: false, error: "UNSUPPORTED_ACTION", action: args.action };
}

export const computerUseTools = [
  define(
    "computer_use",
    "Drive the desktop OS GUI on Windows and macOS (open_url, capture, click, double_click, right_click, scroll, type, key, list_apps, list_windows, focus_app).",
    {
      action: z.enum(["capture", "click", "double_click", "right_click", "type", "key", "scroll", "wait", "list_apps", "list_windows", "focus_app", "open_url"]),
      app: z.string().max(256).optional(),
      url: z.string().max(2048).optional(),
      coordinate: z.tuple([z.number(), z.number()]).optional(),
      element: z.number().int().optional(),
      text: z.string().max(4096).optional(),
      keys: z.string().max(128).optional(),
      deltaY: z.number().int().min(-2400).max(2400).optional(),
      durationMs: z.number().int().min(10).max(60000).optional(),
      mode: z.enum(["som", "vision", "ax"]).optional(),
    },
    false,
    async (args) => executeComputerUse(args as ComputerUseArgs),
  ),
];
