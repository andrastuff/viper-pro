# Catatan konteks Viper Pro

Isi di bawah adalah keputusan historis UI asal, bukan keputusan arsitektur Viper Pro saat ini. Untuk autentikasi dan backend Viper Pro, lihat [architecture.md](architecture.md). Keputusan terbuka lama tidak otomatis berlaku untuk fitur Pro.

# Keputusan

## Sudah diputuskan

| ID | Keputusan | Oleh / tanggal |
| --- | --- | --- |
| A-01 | Project terpisah di `D:\Development\App\viper-ui` | User, 18 November 2026 |
| A-02 | Pola integrasi: **embed** (`embed.js` + panel slide kanan berisi iframe viper-ui), bukan copy-paste komponen ke tiap app | User, 18 November 2026 |
| A-03 | Ikon show/hide di header dashboard tiap app; klik → panel slide dari kanan | User, 18 November 2026 |
| A-04 | Pilot di `workspace.duluin.com` (lokal: `localhost:3003`) | User, 18 November 2026 |
| A-05 | Autentikasi utama memakai cookie `APP_TOKEN` yang sudah ada dari login workspace | User, 18 November 2026 |
| A-07 | Route: `/` landing publik, `/chat` (dan `/chat/:conversationId`) chat penuh, `/embed` khusus integrasi ke web app lain | User, 18 November 2026 |
| A-08 | Sign-in tidak dibuat di viper-ui: redirect ke launchpad lewat env `LAUNCHPAD_URL` (halaman SSO login UI, `workspace.duluin.com`) | User, 18 November 2026 |
| A-09 | viper-ui memanggil viper-host **same-origin**: rewrite Next `/viper-api/*` → `VIPER_HOST_URL`. Tidak perlu CORS; viper-host tidak perlu terbuka ke internet | Claude, 18 November 2026 (engine tidak punya opsi CORS) |
| A-10 | **D-01**: viper-host di repo terpisah `D:\Development\App\viper-host` | User, 18 November 2026 |
| A-11 | **D-02**: tanpa tenant untuk MVP (actor = user SSO, app = `duluin`). Alasan di README viper-host | Claude, 18 November 2026; bisa ditambah nanti |
| A-06 | Stack viper-ui: **Next.js 16 (App Router) + Tailwind 4** + gaya shadcn (new-york, lucide), seragam dengan workspace. Guard login di `src/proxy.ts` | User, 18 November 2026 (mengganti usulan Vite) |

## Terbuka (perlu keputusan user sebelum task terkait)

| ID | Pertanyaan | Opsi | Rekomendasi | Memblokir |
| --- | --- | --- | --- | --- |
| D-03 | Domain production viper-ui dan viper-host | mis. `viper.duluin.com` dan `viper-api.duluin.com` | Di bawah domain induk yang sama dengan cookie | U5-01 |
| D-04 | Riwayat chat dipisah per app atau satu untuk semua app? | per app / gabungan | per app (sesuai `data-app`) | U2-05 |
| D-05 | Instruksi host per app | generik Viper + konteks app | generik + 1–2 kalimat per app | U1-02 |
| D-06 | `account_type` saat redirect login ke launchpad | `launchpad_workspace` (akun hub yang dimiliki semua user) atau account type baru `viper` di SSO | `launchpad_workspace` dulu; account type khusus bila nanti perlu izin/langganan Viper | U2-08 |
