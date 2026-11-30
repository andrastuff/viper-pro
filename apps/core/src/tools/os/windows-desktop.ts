import path from "node:path";
import fs from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { appPath } from "../../config/app-root.js";
import {
  WIN32_MOUSE_TYPE,
  buildWinCaptureScript,
  buildWinComboScript,
  resolveWinComboVirtualKeys,
} from "./windows-desktop-scripts.js";

const execFileAsync = promisify(execFile);

async function runPowerShell(script: string): Promise<string> {
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const { stdout } = await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand", encoded],
    { timeout: 15_000, windowsHide: true },
  );
  return stdout.trim();
}

export function escapeWindowsSendKeys(text: string): string {
  return text.replace(/([+^%~(){}[\]])/g, "{$1}").replace(/\r?\n/g, "{ENTER}");
}

const WIN_KEY_TOKENS: Readonly<Record<string, string>> = {
  enter: "{ENTER}", return: "{ENTER}", tab: "{TAB}", esc: "{ESC}", escape: "{ESC}",
  space: " ", backspace: "{BACKSPACE}", delete: "{DELETE}", del: "{DELETE}",
  up: "{UP}", down: "{DOWN}", left: "{LEFT}", right: "{RIGHT}",
  home: "{HOME}", end: "{END}", pgup: "{PGUP}", pageup: "{PGUP}", pgdn: "{PGDN}", pagedown: "{PGDN}",
};

export function resolveWindowsSendKeys(rawKeys: string): string {
  const parts = rawKeys.trim().toLowerCase().split("+").map(p => p.trim()).filter(Boolean);
  let prefix = "";
  const body: string[] = [];
  for (const part of parts) {
    if (part === "ctrl" || part === "control") prefix += "^";
    else if (part === "alt") prefix += "%";
    else if (part === "shift") prefix += "+";
    else if (/^f\d{1,2}$/.test(part)) body.push(`{${part.toUpperCase()}}`);
    else if (WIN_KEY_TOKENS[part]) body.push(WIN_KEY_TOKENS[part]!);
    else body.push(escapeWindowsSendKeys(part));
  }
  const keyExpr = body.join("");
  return prefix ? `${prefix}(${keyExpr})` : keyExpr;
}

export async function winListApps() {
  const script = `
$wins = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } |
  Select-Object @{n='pid';e={$_.Id}}, @{n='process';e={$_.ProcessName}}, @{n='title';e={$_.MainWindowTitle}}
ConvertTo-Json -InputObject @($wins) -Compress`;
  try {
    const out = await runPowerShell(script);
    const parsed = out ? JSON.parse(out) as Array<{ pid: number; process: string; title: string }> : [];
    const windows = Array.isArray(parsed) ? parsed : [parsed];
    const apps = [...new Set(windows.map(w => w.process).filter(Boolean))];
    return { ok: true, platform: "win32", apps, windows };
  } catch (error) {
    return { ok: false, platform: "win32", error: error instanceof Error ? error.message : String(error) };
  }
}

export async function winFocusApp(app: string) {
  const clean = app.replace(/[^a-zA-Z0-9 _.-]/g, "").trim();
  if (!clean) return { ok: false, error: "Invalid app name for focus_app" };
  const b64Target = Buffer.from(clean, "utf8").toString("base64");
  const script = `${WIN32_MOUSE_TYPE}
$target = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64Target}')).ToLowerInvariant()
$proc = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and ($_.ProcessName.ToLowerInvariant() -like "*$target*" -or $_.MainWindowTitle.ToLowerInvariant() -like "*$target*") } | Select-Object -First 1
if (-not $proc) { Write-Output '{"found":false}'; exit 0 }
$hwnd = $proc.MainWindowHandle
if ([ViperWinMouse]::IsIconic($hwnd)) { [ViperWinMouse]::ShowWindow($hwnd, 9) | Out-Null }
[ViperWinMouse]::SetForegroundWindow($hwnd) | Out-Null
$fg = [ViperWinMouse]::GetForegroundWindow()
if ($fg -ne $hwnd) {
  $curTid = [ViperWinMouse]::GetCurrentThreadId()
  $fgPid = [uint32]0
  $fgTid = [ViperWinMouse]::GetWindowThreadProcessId($fg, [ref]$fgPid)
  if ($fgTid -ne 0 -and $fgTid -ne $curTid) {
    [ViperWinMouse]::AttachThreadInput($curTid, $fgTid, $true) | Out-Null
    [ViperWinMouse]::BringWindowToTop($hwnd) | Out-Null
    [ViperWinMouse]::SetForegroundWindow($hwnd) | Out-Null
    [ViperWinMouse]::AttachThreadInput($curTid, $fgTid, $false) | Out-Null
  } else {
    [ViperWinMouse]::BringWindowToTop($hwnd) | Out-Null
    [ViperWinMouse]::SetForegroundWindow($hwnd) | Out-Null
  }
  Start-Sleep -Milliseconds 80
  $fg = [ViperWinMouse]::GetForegroundWindow()
}
$afterPid = [uint32]0
[void][ViperWinMouse]::GetWindowThreadProcessId($fg, [ref]$afterPid)
$verified = ($fg -eq $hwnd) -or ($afterPid -eq [uint32]$proc.Id)
[pscustomobject]@{
  found = $true
  verified = $verified
  pid = $proc.Id
  foregroundPid = $afterPid
  focused = ($proc.ProcessName + ":" + $proc.MainWindowTitle)
} | ConvertTo-Json -Compress`;
  try {
    const res = await runPowerShell(script);
    const parsed = JSON.parse(res) as { found: boolean; verified?: boolean; pid?: number; foregroundPid?: number; focused?: string };
    if (!parsed.found) return { ok: false, platform: "win32", error: `Window not found matching '${clean}'` };
    if (!parsed.verified) {
      return {
        ok: false,
        platform: "win32",
        verified: false,
        pid: parsed.pid,
        foregroundPid: parsed.foregroundPid,
        focused: parsed.focused,
        error: `Window '${parsed.focused}' found (pid ${parsed.pid}), but Windows kept foreground focus on pid ${parsed.foregroundPid}. Use click on window coordinates instead.`,
      };
    }
    return { ok: true, platform: "win32", verified: true, pid: parsed.pid, focused: parsed.focused };
  } catch (error) {
    return { ok: false, platform: "win32", error: error instanceof Error ? error.message : String(error) };
  }
}

export async function winCapture(mode?: "som" | "vision" | "ax") {
  const dir = appPath("output", "browser");
  await fs.mkdir(dir, { recursive: true });
  const filename = `desktop_${Date.now()}.png`;
  const fullPath = path.join(dir, filename);
  const b64Path = Buffer.from(fullPath, "utf8").toString("base64");
  const includeAx = mode === "ax" || mode === "som";
  const script = buildWinCaptureScript(b64Path, includeAx);
  try {
    const out = await runPowerShell(script);
    const meta = out ? JSON.parse(out) as { screen?: number[]; origin?: number[]; foregroundWindow?: unknown; elements?: unknown[] } : {};
    return {
      ok: true,
      platform: "win32",
      action: "capture",
      mode: mode ?? "vision",
      path: fullPath,
      filename,
      screen: meta.screen,
      // Image pixel (0,0) is this virtual-screen point; it is negative when a monitor sits left of / above the primary.
      origin: meta.origin ?? [0, 0],
      foregroundWindow: meta.foregroundWindow ?? null,
      ...(includeAx ? { elements: meta.elements ?? [] } : {}),
    };
  } catch (error) {
    return { ok: false, platform: "win32", error: error instanceof Error ? error.message : String(error) };
  }
}

export async function winClick(x: number, y: number, kind: "click" | "double_click" | "right_click") {
  const xi = Math.round(x);
  const yi = Math.round(y);
  const events = kind === "right_click"
    ? "[ViperWinMouse]::mouse_event(0x0008,0,0,0,[UIntPtr]::Zero); [ViperWinMouse]::mouse_event(0x0010,0,0,0,[UIntPtr]::Zero);"
    : kind === "double_click"
      ? "[ViperWinMouse]::mouse_event(0x0002,0,0,0,[UIntPtr]::Zero); [ViperWinMouse]::mouse_event(0x0004,0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 60; [ViperWinMouse]::mouse_event(0x0002,0,0,0,[UIntPtr]::Zero); [ViperWinMouse]::mouse_event(0x0004,0,0,0,[UIntPtr]::Zero);"
      : "[ViperWinMouse]::mouse_event(0x0002,0,0,0,[UIntPtr]::Zero); [ViperWinMouse]::mouse_event(0x0004,0,0,0,[UIntPtr]::Zero);";
  const script = `${WIN32_MOUSE_TYPE}
[ViperWinMouse]::SetCursorPos(${xi}, ${yi}) | Out-Null
${events}`;
  try {
    await runPowerShell(script);
    return { ok: true, platform: "win32", action: kind, clicked: [xi, yi] };
  } catch (error) {
    return { ok: false, platform: "win32", error: error instanceof Error ? error.message : String(error) };
  }
}

export async function winScroll(deltaY: number, coordinate?: readonly [number, number]) {
  const move = coordinate && Number.isFinite(coordinate[0]) && Number.isFinite(coordinate[1])
    ? `[ViperWinMouse]::SetCursorPos(${Math.round(coordinate[0])}, ${Math.round(coordinate[1])}) | Out-Null`
    : "";
  const wheel = Math.round(Math.max(-2400, Math.min(2400, deltaY)));
  const script = `${WIN32_MOUSE_TYPE}
${move}
[ViperWinMouse]::mouse_event(0x0800, 0, 0, ${wheel}, [UIntPtr]::Zero)`;
  try {
    await runPowerShell(script);
    return { ok: true, platform: "win32", scrolled: wheel };
  } catch (error) {
    return { ok: false, platform: "win32", error: error instanceof Error ? error.message : String(error) };
  }
}

export function buildWinTypeScript(text: string): { mode: "clipboard" | "sendkeys"; script: string } {
  if (text.length > 80 || /[\r\n]/.test(text)) {
    const b64 = Buffer.from(text, "utf8").toString("base64");
    return {
      mode: "clipboard",
      script: `
Add-Type -AssemblyName System.Windows.Forms
$prev = $null
try { if ([System.Windows.Forms.Clipboard]::ContainsText()) { $prev = [System.Windows.Forms.Clipboard]::GetText() } } catch {}
$txt = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'))
[System.Windows.Forms.Clipboard]::SetText($txt)
[System.Windows.Forms.SendKeys]::SendWait('^v')
Start-Sleep -Milliseconds 120
if ($null -ne $prev) { try { [System.Windows.Forms.Clipboard]::SetText($prev) } catch {} }`,
    };
  }
  const b64 = Buffer.from(escapeWindowsSendKeys(text), "utf8").toString("base64");
  return {
    mode: "sendkeys",
    script: `
Add-Type -AssemblyName System.Windows.Forms
$txt = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'))
[System.Windows.Forms.SendKeys]::SendWait($txt)`,
  };
}

export async function winType(text: string) {
  const { mode, script } = buildWinTypeScript(text);
  try {
    await runPowerShell(script);
    return { ok: true, platform: "win32", mode, typedLength: text.length };
  } catch (error) {
    return { ok: false, platform: "win32", mode, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function winKey(keys: string) {
  const winCombo = resolveWinComboVirtualKeys(keys);
  if (winCombo) {
    try {
      await runPowerShell(buildWinComboScript(winCombo));
      return { ok: true, platform: "win32", key: keys };
    } catch (error) {
      return { ok: false, platform: "win32", error: error instanceof Error ? error.message : String(error) };
    }
  }
  const chord = resolveWindowsSendKeys(keys);
  const b64 = Buffer.from(chord, "utf8").toString("base64");
  const script = `
Add-Type -AssemblyName System.Windows.Forms
$k = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'))
[System.Windows.Forms.SendKeys]::SendWait($k)`;
  try {
    await runPowerShell(script);
    return { ok: true, platform: "win32", key: keys };
  } catch (error) {
    return { ok: false, platform: "win32", error: error instanceof Error ? error.message : String(error) };
  }
}
