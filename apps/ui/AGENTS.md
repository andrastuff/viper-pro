<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# viper-ui (`apps/ui` di monorepo viper-pro): aturan untuk agen dan developer

Berlaku untuk Claude, Gemini, GPT/Codex, dan developer manusia.

> **Monorepo (2026-11-23):** UI Viper Pro sekarang hanya ada di `D:\Development\App\viper-pro\apps\ui`, disalin dari
> `viper-ui@ce10c07`. Repo `viper-ui` lama milik viper-host dan **bukan lagi** bagian dari Viper Pro: jangan edit di
> sana untuk pekerjaan Viper Pro. Backend ada di `apps/core`. Aturan level monorepo: `AGENTS.md` di root.

## Urutan baca

1. `README.md`
2. `docs/development-checklist.md` dan `docs/progress.md` (status sebenarnya)
3. `docs/development-plan.md` (task kamu)
4. `docs/architecture.md` dan `docs/decisions.md`

## Cara kerja bersama

- **Klaim dulu:** ubah kolom "Pemilik" di checklist dan tambah entri `CLAIM` di progress sebelum mulai. Satu task,
  satu pemilik aktif.
- **Satu task per commit/PR** dengan pesan yang menyebut ID task (mis. `U2-03: ...`).
- **Selesai = acceptance terpenuhi + bukti.** Centang checklist hanya setelah `npm run check` hijau dan bukti
  (perintah + hasil) dicatat di progress. Bila ada yang tidak bisa diuji, tulis alasannya.
- **Keputusan terbuka** (`docs/decisions.md`, D-xx) tidak boleh diasumsikan; tanyakan ke user atau kerjakan task lain.
- **Jangan edit repo lain** (`viper-engine`, `workspace.duluin`, `gateway_v3`, `viper-ui` lama, …) kecuali task-nya
  memang untuk itu (U1-04, U4-01). Perubahan di repo lain harus kecil, terpisah, dan dicatat. `apps/core` ada di repo
  yang sama dan boleh diubah bila task-nya memerlukan; klaim dulu dengan `work_claim` / `scripts/claims.mjs`.
- Di `viper-engine`, ikuti `viper-engine/AGENTS.md` (lane, batas ukuran, dan handoff). Endpoint baru di sana dikerjakan
  oleh owner lane engine.

## Stack dan perintah

- **Next.js 16.4 (App Router, `cacheComponents`), React 19, Tailwind 4, gaya shadcn (new-york, lucide), Vitest.**
  Next 16 berbeda dari versi lama: baca `node_modules/next/dist/docs/` sebelum memakai API baru (blok di atas).
- Jalankan perintah dari path **`D:\Development\App\viper-pro\apps\ui`** (huruf drive besar). Dari `d:\` (kecil), Vitest di
  Windows memuat modul dua kali dan semua test gagal dengan `Cannot read properties of undefined (reading 'config')`.
- `npm run dev` (port 3100), `npm run check` (typegen + typecheck + lint + test), `npm run build` (embed + Next),
  `npm run build:embed` (loader → `public/embed/v1.js`). Demo panel: `http://localhost:3100/embed-demo.html`.
- Lint menegakkan batas di bawah (`max-lines`, `max-lines-per-function`, `complexity`, tanpa `any`).

## Kontrak chat (kerja paralel)

- UI **hanya** memakai `useChat()` dan tipe di `src/lib/chat/types.ts`. Komponen tidak boleh memanggil HTTP/SSE sendiri.
- `NEXT_PUBLIC_VIPER_DRIVER=mock` (default) memakai `MockChatDriver`. Skenario dipicu kata kunci; daftarnya ada di
  `src/lib/chat/mock-scenarios.ts`. Driver HTTP (U2-01) memakai kontrak yang sama, sehingga UI tidak perlu diubah.
- Mengubah `types.ts` butuh kesepakatan: catat di progress dan beri tahu pemilik lane lain.
- Pembagian folder: tampilan di `src/components/**`, `src/app/**/page.tsx`, `src/app/globals.css`; logika di
  `src/lib/**`, `src/proxy.ts`; loader di `loader/`.

## Batas kualitas

- TypeScript strict, tanpa `any`. File ≤ 300 baris, fungsi ≤ 60 baris; pecah per tanggung jawab.
- Komponen kecil dan bisa dites; logika (client API, SSE, protokol `postMessage`) terpisah dari tampilan.
- Setiap fitur punya test (Vitest untuk logika; Playwright untuk embed dan E2E).
- Aksesibilitas: bisa dipakai dengan keyboard, label ARIA, kontras cukup.

## Keamanan (wajib)

- Tidak ada kunci API model atau secret di viper-ui. Browser hanya bicara ke viper-host.
- Token tidak boleh ditaruh di URL, log, atau `localStorage`.
- Semua `postMessage` memeriksa `origin` dan `source`. `data-app` dan konteks halaman bukan otorisasi.
- Markdown dari model disanitasi; tidak ada HTML mentah.
- Jangan menyalin `.env` dari project lain. Jangan mencetak token atau secret di output.

## Lingkungan lokal

| Layanan | Alamat | Catatan |
| --- | --- | --- |
| workspace.duluin | `http://localhost:3003` | Login di sini untuk mendapat cookie `APP_TOKEN` |
| SSO | `http://127.0.0.1:8010/api` | Request pertama setelah idle bisa lambat (10–25 dtk) |
| gateway_v3 MCP | `http://127.0.0.1:9996/api/v2/mcp` | |
| service_attendance / service_employees | 4446 / 5555 | Data dummy: `viper-engine/docs/integration/workin-mcp-testing.md` |
| viper-host | ditentukan U1-01 | |
| viper-ui dev | `http://localhost:3100` (`npm run dev`) | Satu site dengan `localhost:3003`, sehingga cookie terbaca |
