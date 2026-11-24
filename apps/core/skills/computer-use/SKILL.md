---
name: computer-use
description: "Drive the desktop background-first: accessibility tree capture, UI element interaction, and visual verification."
version: 2.1.0
tags: [computer-use, desktop, automation, gui, accessibility]
parameters:
  type: object
  properties: {}
---

# Computer Use & Desktop Automation

Drive desktop and window interactions in the background without stealing user cursor or keyboard focus.

## Core Principles

1. **Background-First**: Actions do not hijack mouse movements or keyboard input. The user can continue working while automation runs.
2. **Index-Based Targeting**: Always prefer accessibility element indexes `#N` over raw pixel coordinates. Accessibility elements provide deterministic handles that survive DPI scaling and resolution changes.
3. **Capture & Verify**: Always capture screen state before clicking, and verify the resulting UI state after any consequential action.

## Workflow

### 1. Capture Screen & Accessibility State
Capture current window state:
- Screenshot + indexed accessibility tree:
  ```
  #1  AXButton 'Back' @ (12, 80, 28, 28)
  #2  AXTextField 'Address bar' @ (80, 80, 900, 32)
  #7  Link 'Sign In' @ (900, 420, 80, 24)
  ```

### 2. Interact by Element Index
Target the control by its numbered element index rather than guessing (x, y) coordinates:
```
action: click, element: 7
```

### 3. Verify Result State
Re-capture after state-changing interactions to confirm the operation succeeded.

## Capture Modes

| Mode | Returns | Best For |
|---|---|---|
| `som` (default) | Screenshot + indexed element list | Vision & multimodal models |
| `vision` | Plain screenshot, no elements | Pixel-only coordinate verification |
| `ax` | Element list only, no image | Text-only models or fast checks |


## Pitfalls
- Screenshot web: jika tool browser_screenshot / browser_session_open gagal (EXECUTION_FAILED) dan desktop capture diblokir (SCREEN_CAPTURE_RESTRICTED di macOS tanpa izin Screen Recording), gunakan Chrome for Testing bawaan Playwright via shell: "$HOME/Library/Caches/ms-playwright/chromium-1228/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" --headless=new --no-sandbox --disable-gpu --hide-scrollbars --window-size=1000,1400 --timeout=25000 --virtual-time-budget=12000 --screenshot=output/browser/nama.png "URL". WAJIB sertakan --timeout: tanpa itu proses (terutama chrome-headless-shell) bisa hang sampai timeout shell dan tidak menulis file. Setelah itu artifact_publish untuk file di output/browser/.