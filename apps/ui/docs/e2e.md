# Catatan konteks Viper Pro

Panduan dan hasil berikut adalah pengujian historis stack UI asal, bukan instruksi E2E Viper Pro atau bukti pengujian saat ini. Untuk perintah yang tersedia lihat [README UI](../README.md), konfigurasi Playwright, dan tes yang relevan.

# E2E lokal (U4-03)

Playwright menguji alur nyata dari browser:
workspace (3003) → `embed.js` → panel `/embed` (viper-ui 3100) → `/viper-api` → viper-host (4300) → gateway (9996) → service.

| Test | Yang dibuktikan | Panggilan model |
| --- | --- | --- |
| panel menjawab pertanyaan baca, lalu riwayat | ikon header membuka panel, cookie launchpad dipakai, jawaban berisi `1991` (profil Ardi Mahendra), tanpa banner error; setelah reload halaman, percakapan ada di Riwayat dan terbuka lengkap (`GET /api/v1/conversations`) | 1 run |
| aksi tulis berhenti di approval, lalu ditolak | `create_schedule` memunculkan kartu approval; tombol "Tolak" menutup kartu; model mengonfirmasi batal; di DB `tool_calls.status = rejected`, tidak ada data dibuat | 1 run |
| tutup panel | tombol "Tutup panel" di iframe menutup panel di halaman induk (`postMessage` close) | — |

## Menjalankan

1. Nyalakan stack lokal: SSO 8010, gateway 9996, service employees/attendance, viper-host 4300, viper-ui 3100 (`npm run dev`),
   workspace 3003 (`NEXT_PUBLIC_VIPER_URL=http://localhost:3100`).
2. Simpan `APP_TOKEN` launchpad yang valid di sebuah file di luar repo. Jangan commit file ini, dan hapus setelah selesai.
3. Jalankan dari path `D:\` (huruf besar):

```powershell
$env:E2E_TOKEN_FILE = 'C:\path\ke\token.txt'
npm run test:e2e
```

Tanpa `E2E_TOKEN_FILE`, test di-skip. Browser default adalah Edge bawaan Windows (`E2E_BROWSER_CHANNEL=chrome` untuk
Chrome), jadi tidak perlu `playwright install`. Pertanyaan dan jawaban bisa diganti: `E2E_READ_QUESTION`,
`E2E_READ_EXPECT` (regex), `E2E_WRITE_REQUEST`.

Hasil gagal (screenshot, trace) ada di `e2e/results/`, laporan HTML di `e2e/report/`. Keduanya di-ignore git karena
trace menyimpan cookie (token).

## Hasil 2026-11-18

`3 passed (45.6s)`, model `claude-sonnet-4-6`.

## Hasil 2026-11-18 (audit production)

3/3 lulus, termasuk riwayat setelah reload. Panel yang terbuka diingat per tab (`sessionStorage`), jadi
test hanya mengklik toggle bila `aria-expanded` bukan `true`.

## Catatan kestabilan

- **SSO lokal adalah bottleneck.** `php artisan serve` di Windows melayani satu request sekaligus (worker paralel tidak
  didukung di Windows). Saat workspace, viper-host, gateway, dan service memvalidasi token bersamaan, request antre
  sampai 8–11 detik dan bisa timeout. Gejalanya: `POST /conversations` 500 dan `tool.failed` dengan
  `SSO unavailable: ECONNABORTED` di log service. Jalankan E2E saat tidak ada chat lain, atau sajikan SSO lewat
  Apache/nginx + php-cgi Laragon.
- **Dev server.** Jika file viper-ui sedang diedit, Fast Refresh bisa me-reload iframe di tengah test (riwayat hilang).
  Untuk CI, jalankan terhadap `next build && next start`.
- Prompt tulis harus memakai tool yang benar-benar butuh approval. Saat ini hanya `hris_attendance_create_schedule`
  (tipe shift hanya bisa dibaca).
