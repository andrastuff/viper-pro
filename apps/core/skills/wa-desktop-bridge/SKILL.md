---
name: wa-desktop-bridge
description: "Jembatan perintah WhatsApp ke kontrol desktop laptop: capture dan list aplikasi bebas, aksi tulis satu per satu dengan approval WA, login/OTP/keuangan dilarang."
version: 1.0.0
tags: ["whatsapp", "desktop", "approval", "policy"]
---

# wa-desktop-bridge SOP

## Tujuan
Menerima perintah desktop dari WhatsApp dan menjalankannya lewat computer_use, dengan batas keamanan.

## Gerbang pengirim
- Hanya terima perintah desktop dari nomor/kontak yang ada di allowlist WA yang dikonfigurasi pengguna.
- Pengirim di luar allowlist: tolak dengan satu kalimat, jangan jalankan tool apa pun.

## Tingkat aksi
1. **Baca (otomatis, tanpa approval)**: computer_use list_apps, list_windows, capture (mode ax atau som). Hasil capture dikirim sebagai file/ringkasan, jangan kirim isi layar sensitif tanpa konfirmasi.
2. **Tulis (wajib approval WA per aksi)**: focus_app, open_url, click, double_click, right_click, type, key, scroll. Sebut aplikasi dan aksi persis sebelum eksekusi, tunggu jawaban setuju/tolak dari pengirim, lalu eksekusi satu aksi.
3. **Dilarang (tolak, tidak bisa disetujui dari WA)**: mengisi login, password, OTP, PIN, kartu, transfer, pembayaran, persetujuan transaksi, dan menyetujui dialog keamanan sistem.

## Alur wajib
- Capture sebelum dan sesudah aksi tulis; verifikasi hasil dari capture, bukan dari exit code.
- Jika capture kosong atau hanya wallpaper, periksa izin Accessibility dan Screen Recording di macOS, lalu minta pengguna mengaktifkannya. Jangan mengulang capture berkali-kali.
- Jika aksi gagal atau UI berubah tak terduga, berhenti dan laporkan ke WA.

## Audit
Catat setiap perintah: waktu, pengirim, aksi, aplikasi, approval (ya/tidak), hasil. Gunakan log yang sudah ada di viper-whatsapp.

## Pitfalls
- Exit code 0 bukan bukti hasil benar.
- Izin Screen Recording yang belum aktif menghasilkan capture kosong.
- Perintah ambigu ("klik tombol itu") harus diklarifikasi, bukan ditebak.
