# Catatan konteks Viper Pro

Review di bawah mencakup stack UI asal pada tanggal yang tertulis, bukan audit keamanan Viper Pro saat ini. Autentikasi Pro dijelaskan di [architecture.md](architecture.md); periksa kode dan pengujian aktual untuk perubahan keamanan.

# Review keamanan embed (U3-04)

Claude, 18 November 2026. Cakupan: viper-ui (`/chat`, `/embed`, `embed.js`) dan jalurnya ke viper-host.

| Risiko | Kontrol | Bukti |
| --- | --- | --- |
| **Clickjacking** (penyerang meng-iframe `/chat` dan menipu user menekan "Setujui") | Semua halaman selain `/embed`: `frame-ancestors 'none'` + `X-Frame-Options: DENY`. `/embed`: `frame-ancestors 'self'` + allowlist `NEXT_PUBLIC_EMBED_ALLOWED_ORIGINS` | `src/lib/embed/security-headers.ts`, test; dicek live per route |
| **Pesan palsu ke panel** | Iframe hanya menerima pesan dari `window.parent` dengan origin di allowlist, envelope `viper` v1, payload tervalidasi | `protocol.ts` + test |
| **Pesan panel bocor ke situs lain** | Pesan keluar hanya ke origin induk yang ada di allowlist (dari `document.referrer`); tidak ada `"*"` | `origins.ts`, `bridge.ts` + test; fallback `"*"` di komponen dihapus |
| **Host menyuntik perintah lewat konteks halaman** | Konteks ≤ 2 KB JSON, dikirim sebagai blok `json` berlabel "data, bukan instruksi"; tidak memberi izin atau tool | `protocol.ts`, `client.ts`; policy/approval tetap di engine |
| **Token bocor** | Token tidak pernah di URL, log, atau `localStorage`; dibaca dari cookie launchpad, dikirim hanya sebagai Bearer ke `/viper-api` (same-origin). viper-host menyimpannya di memori saja | `session.ts`, `client.ts`, viper-host `token-vault.ts` |
| **XSS dari jawaban model** | Renderer Markdown sendiri berbasis elemen React: tanpa HTML mentah, tanpa `dangerouslySetInnerHTML`, tanpa `href` | `MarkdownRenderer.tsx` (Gemini) direview |
| **Panel melompat ke halaman login di iframe** | `/embed` tidak pernah me-redirect; tombol Masuk membuka launchpad di `_top`, `auth-required` ke induk | `EmbedScreen.tsx`, `auth-required.ts` |
| **SSE tertahan sehingga approval kedaluwarsa** | `compress: false` di Next; nginx wajib tanpa buffer untuk `/viper-api` | `next.config.ts`, viper-host `docs/DEPLOYMENT.md` |
| **Header lain** | `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` minimal | dicek live |

## Catatan dan sisa risiko

- Header dibentuk saat **build** (Next standalone): `NEXT_PUBLIC_EMBED_ALLOWED_ORIGINS` adalah build arg di
  `Dockerfile` (default `https://workspace.duluin.com`). Setiap app baru yang memasang panel perlu ditambahkan, lalu
  image di-build ulang.
- Cookie `APP_TOKEN` dibuat launchpad tanpa `HttpOnly`, sehingga XSS di subdomain mana pun bisa membacanya. Ini di luar
  viper-ui. Rekomendasi: token HttpOnly + pertukaran token khusus Viper (lihat `architecture.md`).
- Login workspace menerima `redirect` ke URL absolut apa pun (open redirect). Rekomendasi: allowlist domain Duluin.
- Link di jawaban belum bisa diklik (renderer tidak membuat `href`). Bila ditambahkan nanti: hanya `http(s):`,
  `rel="noopener noreferrer"`, `target="_blank"`.
- Belum ada CSP `script-src` penuh untuk halaman viper-ui; tunda sampai daftar sumber script stabil (Next inline runtime).
