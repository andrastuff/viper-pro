---
name: desktop-control-limited
description: "Klik dan ketik di aplikasi desktop yang disebut pengguna, satu aksi per persetujuan. Tanpa login, OTP, atau aksi keuangan, approval, dan pembayaran."
version: 2.0.0
tags: ["desktop", "computer-use", "approval-required"]
---

# desktop-control-limited SOP

# Desktop control (terbatas)

Skill ini hanya untuk klik dan ketik. Untuk melihat layar, pakai `desktop-capture-readonly`.

## Batas aplikasi dan aksi
- Aplikasi: hanya yang disebut pengguna untuk aksi itu. Awalnya Google Chrome.
- Diizinkan: `click` dan `type`.
- Tidak termasuk: `key`, `scroll`, `open_url`, `focus_app` tanpa persetujuan terpisah.

## Dilarang
- Login, OTP, dan kode verifikasi.
- Aksi pada akun keuangan, tab Approval, dan pembayaran: transfer, konfirmasi, tombol "done" atau "oke" di chat, dan isian nomor rekening.
- Aksi yang tidak disebutkan pengguna secara spesifik.

## Alur per aksi
1. Ambil tangkapan (`capture`) dan periksa target. Jika tab atau halaman bukan yang dimaksud, berhenti.
2. Sebut aplikasi, elemen target, dan isi yang akan diketik. Tunggu "ya" pengguna untuk aksi itu.
3. Jalankan satu aksi.
4. Ambil tangkapan ulang dan laporkan hasilnya. Jika tidak sesuai, berhenti dan tanyakan.

## Koordinat dan elemen
- Klik berbasis elemen hanya dipakai jika tangkapan mengembalikan daftar elemen teks.
- Jika hanya gambar, klik dengan koordinat dianggap berisiko: sebut koordinatnya ke pengguna dan minta persetujuan lebih dulu.

## Pitfall
- Capture yang kosong atau berisi wallpaper berarti izin Accessibility atau Screen Recording belum aktif. Minta pengguna mengaktifkannya, jangan diulang.
- Pemasangan skill tidak memberi izin macOS.

## Kapan dipakai
Pengguna meminta aksi kecil yang jelas di aplikasi desktop ("klik tombol Export di Chrome", "ketik 'laporan Q4' di kolom cari"). Untuk rangkaian aksi panjang atau perintah dari WhatsApp pakai `wa-desktop-bridge`.

## Contoh satu putaran
1. `capture` Chrome: tab aktif "Dashboard Penjualan", tombol "Export" terlihat di (x=1180,y=96).
2. Ke pengguna: "Saya akan klik tombol Export (1180,96) di Chrome, tab Dashboard Penjualan. Lanjut?" Tunggu "ya".
3. `click`. 4. `capture` ulang: dialog unduh muncul. Laporan: "Dialog Export terbuka; mau saya pilih format?" (aksi berikutnya = persetujuan baru).

## Aturan tambahan
- Jangan mengetik data sensitif (kata sandi, nomor kartu, rekening) walau diminta; arahkan pengguna mengetiknya sendiri.
- Jangan mengklik tombol yang bersifat tak dapat dibatalkan (Hapus, Kirim, Bayar, Konfirmasi) tanpa menyebut konsekuensinya dan meminta persetujuan khusus.
- Tangkapan layar bisa berisi data pribadi; jangan menyalinnya ke tempat lain.
- Hentikan segera bila layar menampilkan hal tak terduga (pop-up izin, peringatan keamanan, halaman login).

## Verifikasi
Tiap aksi dibuktikan dengan tangkapan setelahnya, bukan dengan "tidak ada galat".
