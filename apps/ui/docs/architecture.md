# Arsitektur UI Viper Pro

## Komponen dan alur

`apps/ui` adalah aplikasi Next.js 16 dalam monorepo Viper Pro. `apps/core` adalah host agen dan API yang menjalankan Viper Engine. Saat konfigurasi root mengikuti `.env.example`, UI berada pada port 3100 dan core pada port 4400. Browser mengirim request same-origin ke `/viper-api/*`; rewrite Next meneruskannya ke `VIPER_HOST_URL`, yaitu alamat core. Streaming run menggunakan SSE. Variabel yang namanya mengandung `HOST` adalah konfigurasi backend, bukan ketergantungan pada proyek lain.

Komponen tampilan berada di `src/components` dan `src/app`; logika chat dan driver berada di `src/lib/chat`. Komponen memakai `useChat()` dan kontrak di `types.ts`; driver HTTP menangani API dan event, sementara driver mock dipakai untuk skenario tanpa backend. Loader embed berada di `loader/` dan protokolnya di `src/lib/embed/`.

Web meminta fase model sementara dengan `X-Viper-Run-Progress: 1` saat membuka SSE. Fase berpikir dan persiapan panggilan tool mengikuti ID langkah model. Setelah teks, keputusan, atau status menunggu diterima, timeline mengikuti event jawaban dan tool yang berlaku. Cursor replay dan riwayat mengikuti event durable.

## Riwayat dan pemeriksaan proyek

Driver mulai dari 30 pesan terbaru. Halaman sebelumnya dimuat dari cursor saat pengguna menggulir atau menekan tombol riwayat. Driver menyatukan bagian dari giliran yang sama jika suatu halaman memisahkan panggilan tool dan hasilnya. Saat idle, driver mengecek revisi dan status run, lalu mengambil pesan baru hanya bila diperlukan. SSE masih menyuplai aktivitas run yang sedang berjalan.

Kartu hasil pemeriksaan di jawaban membaca hasil tersimpan dari `os_project_check`. Status lulus, gagal, dilewati, dan tidak tuntas mengikuti tiap pemeriksaan. Jika ada edit file yang tercatat sesudah pemanggilan check dalam jawaban yang sama, kartu menyarankan verifikasi ulang. Hasil historis belum diikat ke fingerprint checkout.

## Autentikasi Viper Pro

Konfigurasi Viper Pro menggunakan `STANDALONE_AUTH=true`: setup dan akun berada di core, dan route UI `/api/auth/*` mengelola cookie sesi HttpOnly. `src/proxy.ts` menerjemahkan cookie menjadi Bearer untuk core dan memeriksa origin pada request perubahan yang menggunakan sesi. Halaman browser tidak membaca token sesi. Token API terpisah untuk skrip dapat digunakan sebagai Bearer. Alur setup dan proteksi jaringan dijelaskan dalam README root dan kode `src/lib/auth/`.

Kode UI masih memuat alur SSO Launchpad warisan ketika `STANDALONE_AUTH` tidak bernilai `true`. Ini adalah kode kompatibilitas lama, bukan kebutuhan Viper Pro. Default mentah Next serta Docker UI masih mengarah ke konfigurasi lama; gunakan root `.env` dan tinjau [deployment](deployment.md) terutama saat membangun image terpisah. Audit dokumentasi ini tidak menghapus atau memvalidasi alur lama tersebut.

## Embed dan keamanan

`/embed` dan loader dapat dipakai oleh aplikasi host yang dikonfigurasi. `NEXT_PUBLIC_EMBED_ALLOWED_ORIGINS` membatasi origin untuk framing dan `postMessage`; protokol memeriksa origin dan source. Konteks halaman adalah data, bukan otorisasi. Build production memerlukan setidaknya satu origin yang diizinkan. Jangan memasukkan secret model ke browser. Baca implementasi dan tes embed untuk batas perilaku aktual sebelum mengubah integrasi.

Dokumen keputusan dan rencana UI awal mengandung sejarah proyek asal; rujukan ke SSO dan backend lama di sana bukan deskripsi arsitektur Viper Pro saat ini.
