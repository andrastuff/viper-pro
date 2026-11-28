import path from "node:path";
import fs from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { appPath } from "../../config/app-root.js";

const execFileAsync = promisify(execFile);

const WIN32_MOUSE_TYPE = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class ViperWinMouse {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
}
"@`;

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
if (-not $proc) { Write-Output "NOT_FOUND"; exit 0 }
[ViperWinMouse]::ShowWindow($proc.MainWindowHandle, 9) | Out-Null
[ViperWinMouse]::SetForegroundWindow($proc.MainWindowHandle) | Out-Null
Write-Output ("OK:" + $proc.ProcessName + ":" + $proc.MainWindowTitle)`;
  try {
    const res = await runPowerShell(script);
    if (res === "NOT_FOUND") return { ok: false, platform: "win32", error: `Window not found matching '${clean}'` };
    return { ok: true, platform: "win32", focused: res.replace(/^OK:/, "") };
  } catch (error) {
    return { ok: false, platform: "win32", error: error instanceof Error ? error.message : String(error) };
  }
}

export async function winCapture() {
  const dir = appPath("output", "browser");
  await fs.mkdir(dir, { recursive: true });
  const filename = `desktop_${Date.now()}.png`;
  const fullPath = path.join(dir, filename);
  const b64Path = Buffer.from(fullPath, "utf8").toString("base64");
  const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$out = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64Path}'))
$vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
$bmp = New-Object System.Drawing.Bitmap($vs.Width, $vs.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($vs.Left, $vs.Top, 0, 0, $bmp.Size)
$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()`;
  try {
    await runPowerShell(script);
    return { ok: true, platform: "win32", action: "capture", path: fullPath, filename };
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
  if (keys.trim().toLowerCase() === "win") {
    const script = `${WIN32_MOUSE_TYPE}
[ViperWinMouse]::keybd_event(0x5B, 0, 0, [UIntPtr]::Zero)
[ViperWinMouse]::keybd_event(0x5B, 0, 2, [UIntPtr]::Zero)`;
    try {
      await runPowerShell(script);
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
