export const WIN32_MOUSE_TYPE = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class ViperWinMouse {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
}
"@`;

const WIN_VK_MAP: Readonly<Record<string, number>> = {
  win: 0x5b, windows: 0x5b, super: 0x5b, meta: 0x5b, lwin: 0x5b, rwin: 0x5c,
  shift: 0x10, ctrl: 0x11, control: 0x11, alt: 0x12,
  backspace: 0x08, tab: 0x09, enter: 0x0d, return: 0x0d,
  esc: 0x1b, escape: 0x1b, space: 0x20,
  pgup: 0x21, pageup: 0x21, pgdn: 0x22, pagedown: 0x22, end: 0x23, home: 0x24,
  left: 0x25, up: 0x26, right: 0x27, down: 0x28,
  printscreen: 0x2c, prtsc: 0x2c, insert: 0x2d, del: 0x2e, delete: 0x2e,
};

function resolveVirtualKey(token: string): number | null {
  if (WIN_VK_MAP[token] !== undefined) return WIN_VK_MAP[token]!;
  if (/^[a-z0-9]$/.test(token)) return token.toUpperCase().charCodeAt(0);
  const fnMatch = /^f(\d{1,2})$/.exec(token);
  if (fnMatch) {
    const n = Number(fnMatch[1]);
    if (n >= 1 && n <= 24) return 0x6f + n;
  }
  return null;
}

export function resolveWinComboVirtualKeys(rawKeys: string): number[] | null {
  const parts = rawKeys.trim().toLowerCase().split("+").map(p => p.trim()).filter(Boolean);
  if (!parts.some(p => p === "win" || p === "windows" || p === "super" || p === "meta" || p === "lwin" || p === "rwin")) {
    return null;
  }
  const vks: number[] = [];
  for (const part of parts) {
    const vk = resolveVirtualKey(part);
    if (vk === null) return null;
    vks.push(vk);
  }
  return vks.length > 0 ? vks : null;
}

export function buildWinComboScript(vks: readonly number[]): string {
  const downs = vks.map(vk => `[ViperWinMouse]::keybd_event(${vk}, 0, 0, [UIntPtr]::Zero)`);
  const ups = [...vks].reverse().map(vk => `[ViperWinMouse]::keybd_event(${vk}, 0, 2, [UIntPtr]::Zero)`);
  return `${WIN32_MOUSE_TYPE}\n${downs.join("\n")}\nStart-Sleep -Milliseconds 30\n${ups.join("\n")}`;
}

export function buildWinCaptureScript(b64Path: string, includeAx: boolean): string {
  return `${WIN32_MOUSE_TYPE}
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$out = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64Path}'))
$vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
$bmp = New-Object System.Drawing.Bitmap($vs.Width, $vs.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($vs.Left, $vs.Top, 0, 0, $bmp.Size)
$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
$fg = [ViperWinMouse]::GetForegroundWindow()
$fgPid = [uint32]0
[void][ViperWinMouse]::GetWindowThreadProcessId($fg, [ref]$fgPid)
$fgProc = if ($fgPid -ne 0) { Get-Process -Id $fgPid -ErrorAction SilentlyContinue } else { $null }
$fgInfo = if ($fgProc) { @{ pid = $fgProc.Id; process = $fgProc.ProcessName; title = $fgProc.MainWindowTitle } } else { $null }
$elements = @()
if (${includeAx ? "$true" : "$false"} -and $fg -ne [IntPtr]::Zero) {
  try {
    Add-Type -AssemblyName UIAutomationClient
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($fg)
    if ($root) {
      $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
      $idx = 0
      foreach ($el in $all) {
        if ($elements.Count -ge 60) { break }
        try {
          $cur = $el.Current
          if ($cur.IsOffscreen) { continue }
          $r = $cur.BoundingRectangle
          if ([double]::IsInfinity($r.Width) -or [double]::IsInfinity($r.Height) -or $r.Width -le 2 -or $r.Height -le 2) { continue }
          $ct = $cur.ControlType.ProgrammaticName -replace '^ControlType\\.', ''
          $name = if ($cur.Name) { $cur.Name.Trim() } else { '' }
          if (-not $name -and $ct -notin @('Edit','Document','ComboBox','Button')) { continue }
          $idx++
          $elements += [pscustomobject]@{
            id = $idx; type = $ct
            name = if ($name.Length -gt 80) { $name.Substring(0, 80) } else { $name }
            rect = @([int]$r.Left, [int]$r.Top, [int]$r.Width, [int]$r.Height)
            center = @([int]($r.Left + $r.Width / 2), [int]($r.Top + $r.Height / 2))
          }
        } catch {}
      }
    }
  } catch {}
}
[pscustomobject]@{ screen = @($vs.Width, $vs.Height); origin = @($vs.Left, $vs.Top); foregroundWindow = $fgInfo; elements = $elements } | ConvertTo-Json -Depth 4 -Compress`;
}
