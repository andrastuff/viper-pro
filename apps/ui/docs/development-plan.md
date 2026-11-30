# Catatan konteks Viper Pro

Rencana berikut adalah riwayat UI asal dan bukan roadmap Viper Pro saat ini. Rujukan ke backend dan SSO lama tidak menetapkan dependensi Pro; lihat [architecture.md](architecture.md).

# Development plan viper-ui

Status: PLAN, 18 November 2026. Task ID dipakai di [checklist](development-checklist.md) dan [progress](progress.md).
Pemilik yang tertulis adalah **usulan** untuk kerja paralel Claude + Gemini; ubah lewat checklist.

## Fase dan dependensi

```text
U0 fondasi ──► U2 chat core ──► U3 embed ──► U4 pilot workspace ──► U5 rilis
U1 viper-host + engine ─────────┘ (U2-01 dan seterusnya butuh U1-01..03 untuk uji nyata; boleh pakai mock dulu)
```

## U0: Fondasi

- **U0-01 Scaffold.** Next.js 16 + React 19 + Tailwind 4 + TS strict, Vitest, ESLint (batas ukuran), script `check`.
  Batas: file ≤ 300 baris, fungsi ≤ 60 baris. Acceptance: `npm run check` hijau, `npm run dev` menampilkan halaman kosong.
- **U0-02 Tema dan komponen dasar.** Tailwind + gaya shadcn (new-york, warna neutral, lucide), token warna dan
  dark mode setara workspace. Acceptance: halaman contoh komponen (button, input, card, badge, scroll area).
- **U0-03 Kontrak + mock.** Kontrak `ChatDriver`/`useChat` (`src/lib/chat/types.ts`) dan `MockChatDriver` dengan
  skenario (jawaban, approval, klarifikasi, error, kosong, panjang), supaya UI dikerjakan tanpa backend.
  Acceptance: unit test perilaku tiap skenario.

## U1: viper-host dan kebutuhan engine (butuh keputusan D-01, D-02)

- **U1-01 viper-host minimal.** `startEngineHost` dengan `authenticate` = validasi Bearer ke SSO
  (`signin-cookies`, `launchpad_workspace`), scope dari user SSO + app + tenant (D-02). Credential resolver
  meneruskan token user ke gateway MCP. Acceptance: test dengan token valid/invalid/banned; user A tidak bisa
  membaca percakapan user B (404).
- **U1-02 Pemetaan app.** Config `apps.json`: kunci app → connection MCP + instruksi host (D-05). Acceptance:
  `data-app=workspace` hanya memuat connection yang dipetakan; kunci tidak dikenal ditolak.
- **U1-03 CORS dan header.** Allowlist origin viper-ui, termasuk SSE. Acceptance: preflight dan SSE berhasil dari origin
  yang diizinkan, ditolak dari origin lain.
- **U1-04 Engine: daftar percakapan.** `GET /api/v1/conversations` (paged, milik owner, filter app, judul dari
  pesan pertama). **Dikerjakan di viper-engine oleh owner lane engine** (koordinasi dengan GPT), lengkap dengan
  contract dan integration test.

## U2: Chat core (viper-ui)

- **U2-01 Client API.** `HttpChatDriver` yang memenuhi kontrak `ChatDriver`: client HTTP + SSE bertipe dari
  `viper-engine/artifacts/openapi/v1.json`; reconnect dengan
  cursor; idempotency key saat start run. Acceptance: unit test reconnect dan replay tanpa pesan ganda.
- **U2-02 Auth di browser.** Baca `APP_TOKEN`/`app_token`; alur cadangan `postMessage`; 401 → layar "sesi
  berakhir" + event `auth-required`. Acceptance: test tiga jalur (cookie, postMessage, invalid).
- **U2-03 Tampilan percakapan.** Daftar pesan, streaming delta, Markdown tersanitasi (tabel, list), indikator
  "memanggil tool …", tombol stop (cancel run). Acceptance: snapshot test dan uji manual dengan mock.
- **U2-04 Approval dan klarifikasi.** Kartu approval (nama tool, ringkasan argumen, Setujui/Tolak, kedaluwarsa),
  form input untuk `waiting_for_input`. Acceptance: approve/reject terkirim satu kali, status run diperbarui dari SSE.
- **U2-05 Riwayat.** Sidebar di `/chat`: daftar percakapan (U1-04), percakapan baru, judul, per app (D-04); URL `/chat/:conversationId`. Acceptance: pindah
  percakapan memuat snapshot + SSE yang benar.
- **U2-06 Status dan bahasa.** Loading, kosong, error jaringan, provider gagal (pesan ramah), i18n id/en.
- **U2-07 Landing page `/`.** Halaman publik seperti chatgpt.com/claude.ai: penjelasan singkat Viper, contoh
  pertanyaan, tombol **Masuk** atau **Lanjut ke chat** sesuai status cookie. Klik contoh pertanyaan saat sudah login
  membuka `/chat` dengan pertanyaan terisi. Acceptance: responsif (mobile/desktop), Lighthouse a11y ≥ 90.
- **U2-08 Sign-in dan route guard.** Routing `/`, `/chat`, `/chat/:conversationId`, `/embed`. Guard untuk `/chat`:
  tanpa token atau 401 → redirect ke `${LAUNCHPAD_URL}/auth/login?account_type=…&redirect=…`. Bersihkan query
  `sso_user_id`/`app_token` setelah kembali. `/embed` tidak me-redirect di iframe (tombol Masuk ke `window.top`).
  `.env.example` berisi `LAUNCHPAD_URL` dan `NEXT_PUBLIC_VIPER_API_URL`. Acceptance: test guard (tanpa cookie, cookie
  valid, 401), dan uji manual login → kembali ke URL awal.

## U3: Embed

- **U3-01 Halaman `/embed`.** Layout ringkas untuk lebar 320–600px: header kecil (judul, percakapan baru, tutup),
  tanpa sidebar besar.
- **U3-02 Loader `embed.js`.** API di [arsitektur](architecture.md#embedjs-api-untuk-app-host): toggle, mode
  overlay/push (`--viper-offset`), lebar bisa di-drag, lazy iframe, simpan status, `Esc`, a11y, mobile layar penuh.
  Ukuran target < 10 KB gzip. Acceptance: halaman demo HTML polos + test Playwright buka/tutup/push.
- **U3-03 Protokol `postMessage`.** Sesuai tabel di arsitektur; validasi origin dan source di dua sisi; versi
  protokol. Acceptance: test pesan dari origin asing diabaikan.
- **U3-04 Keamanan embed.** CSP `frame-ancestors`, tanpa token di URL, batas ukuran konteks, review checklist keamanan.

## U4: Pilot workspace.duluin (lokal dulu)

- **U4-01 Ikon header.** Tombol di `components/layouts/HeaderWorkspace.tsx` + script loader di layout + satu baris
  CSS push. Perubahan di repo workspace **kecil dan terpisah** (PR sendiri).
- **U4-02 Konteks halaman** (opsional): halaman tertentu memanggil `Viper.setContext`.
- **U4-03 E2E lokal.** Playwright: login workspace → buka panel → tanya "Ardi Mahendra lahir tanggal berapa?" →
  jawaban benar; minta buat jadwal → kartu approval → tolak/terima → hasil. Memakai stack lokal (SSO 8010,
  gateway 9996, attendance 4446, employees 5555, data dummy).

## U5: Rilis

- **U5-01 Build dan deploy.** Static build viper-ui; `embed/v1.js` dengan versi dipin; viper-host di server
  (D-03). Dokumen pemasangan untuk app lain (3 langkah).
- **U5-02 Paket npm** `@duluin/viper-widget` (bila ada app yang butuh). Hook `useViper()` di atas loader yang sama.

## Di luar scope sekarang

Upload file, suara, multi-agent, panel admin connection, tema per app selain warna aksen.
