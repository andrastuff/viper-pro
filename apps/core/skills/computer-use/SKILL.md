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
- Exit code 0 dari alat tangkap layar bukan bukti hasil benar: periksa ukuran file atau isi capture. Pitfall lama hanya membahas Windows; di macOS izin Screen Recording adalah penyebab gagal paling umum.
- Di Windows (win32), computer_use memakai `coordinate: [x, y]` untuk `click`/`scroll` (bukan `element`), dan menolak properti di luar skema resmi. Selalu cek `os_info` atau skema tool sebelum memanggil.
- **Windows (`win32`)**: Gunakan `computer_use` (`capture`, `list_windows`, `focus_app`, `click`/`double_click`/`right_click`, `scroll`, `type`, `key`, `open_url`). Shortcut keyboard didukung via `ctrl+c`, `alt+tab`, `enter`, `esc`, `tab`, `win`. Catatan: `SendKeys` berinteraksi dengan jendela yang sedang fokus, jadi selalu panggil `focus_app` atau `capture` sebelum/sesudah interaksi untuk memverifikasi state UI.
- **Screenshot web**: Jika tool `browser_screenshot` / `browser_session_open` gagal (`EXECUTION_FAILED`) atau di macOS desktop capture diblokir tanpa izin Screen Recording, gunakan Playwright `browser_session_open` atau headless Chrome dengan `--timeout` yang eksplisit lalu `artifact_publish` dari `output/browser/`.

## Rules
- Di macOS, periksa izin Screen Recording dan Accessibility sebelum capture atau klik. Capture yang kosong atau hanya wallpaper berarti izin belum diberikan: minta pengguna mengaktifkannya, jangan mengulang. Aksi pada aplikasi dan akun pengguna mengikuti persetujuan; sebut aplikasi dan aksinya sebelum menjalankan. Untuk video layar gunakan skill screen-record.