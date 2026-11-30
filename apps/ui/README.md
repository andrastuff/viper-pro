# Viper Pro UI

Antarmuka web Next.js 16, React 19 dan Tailwind CSS 4 untuk Viper Pro. UI berada di monorepo yang sama dengan backend `apps/core`; instalasi Viper Pro tidak membutuhkan `viper-host`, Launchpad, atau layanan Duluin.

## Menjalankan

Ikuti [README root](../../README.md) untuk setup dan jalankan `npm run dev` dari root. UI tersedia pada `http://localhost:3100`, core biasanya pada `127.0.0.1:4400`. Root `.env` digunakan bersama; contoh konfigurasi ada di `.env.example` root. Akun, sesi, dan setup dikelola Viper Pro sendiri dengan `STANDALONE_AUTH=true`.

Browser mengakses API melalui `/viper-api/*`; Next meneruskan request ke core melalui `VIPER_HOST_URL`. Nama variabel ini adalah nama konfigurasi lama dan tidak berarti Viper Pro bergantung pada `viper-host`. Lihat [arsitektur](docs/architecture.md) untuk rincian dan batas kompatibilitas lama.

UI memiliki chat, riwayat, persetujuan, pengaturan, dan panel `/embed`. Penggunaan embed dan integrasi pihak ketiga harus dikonfigurasi secara eksplisit; itu bukan prasyarat penggunaan lokal.

## Pengembangan dan verifikasi

Ikuti [aturan agen UI](AGENTS.md) dan [panduan kontribusi](../../CONTRIBUTING.md). Dari root, jalankan `npm run check:ui` untuk typecheck, lint dan Vitest, serta `npm run verify` untuk pemeriksaan lengkap sebelum menyelesaikan perubahan. Tes browser tersedia melalui `npm --prefix apps/ui run test:embed:offline` dan `npm --prefix apps/ui run test:e2e`; periksa konfigurasi dan dependensi tes sebelum menjalankannya.

Untuk deployment, mulai dari [panduan root](../../README.md#host-it-on-your-own-domain). Paket Docker UI terpisah mempunyai default lama yang perlu ditimpa, sebagaimana dijelaskan di [deployment UI](docs/deployment.md).
