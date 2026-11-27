---
name: desktop-capture-readonly
description: "Tangkap layar dan daftar jendela aplikasi di komputer pengguna secara read-only. Aksi klik, ketik, atau fokus tidak termasuk dan butuh persetujuan terpisah."
version: 1.0.0
tags: ["desktop", "computer-use", "read-only"]
---

# desktop-capture-readonly SOP

# Desktop capture (read-only)

Gunakan skill ini untuk melihat keadaan layar tanpa mengubahnya.

## Yang boleh dilakukan tanpa persetujuan tambahan
1. `computer_use` dengan `action: list_windows` dan `app` yang disebut pengguna.
2. `computer_use` dengan `action: capture` dan `mode` sesuai kebutuhan (`som`, `vision`, atau `ax`).

## Aturan
- Sebelum capture, sebut aplikasi yang akan diambil.
- Setelah capture, periksa ukuran file di `output/browser/`. Ukuran sangat kecil atau gambar kosong berarti izin Screen Recording belum aktif: minta pengguna mengaktifkannya, jangan diulang.
- Jika mode `som` atau `ax` tidak mengembalikan daftar elemen teks, laporkan itu. Jangan menebak koordinat klik.
- Tangkapan berisi data pribadi. Sebut file-nya, jangan menampilkan isinya tanpa diminta, dan tawarkan hapus setelah selesai.

## Di luar skill ini
- `click`, `double_click`, `right_click`, `type`, `key`, `focus_app`, `scroll`, `open_url`: butuh persetujuan eksplisit per aksi, dengan menyebut aplikasi dan targetnya.
- Login, OTP, dan aksi pada akun keuangan atau persetujuan pembayaran: tidak dikerjakan lewat skill ini.

## Verifikasi
Setelah aksi yang disetujui, capture ulang dan periksa bahwa keadaan layar berubah sesuai yang diminta sebelum melapor selesai.
