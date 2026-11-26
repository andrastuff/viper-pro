---
name: email-smtp
description: "Check SMTP status, compose clear notifications/digests, and send emails via Viper's built-in SMTP channel."
version: 1.0.0
tags: [email, smtp, notifications, communication]
parameters:
  type: object
  properties: {}
---

# Email SMTP Channel & Notifications

Gunakan saluran Email SMTP untuk mengirim ringkasan laporan, peringatan, atau hasil pekerjaan terjadwal kepada pengguna atau penerima lain.

## Alur Kerja Standar

1. **Periksa Kesiapan**:
   Panggil `email_status` lebih dulu untuk memastikan SMTP aktif (`connected: true`), mengetahui alamat pengirim (`from`), dan mengecek apakah ada `defaultRecipient`.
2. **Susun Isi Ringkas & Jelas**:
   - **Subject**: pendek, spesifik, dan mudah dipindai (`[Laporan Harian] Status Build & Issue`, dsb.).
   - **Body**: gunakan plain text rapi dengan poin utama di bagian atas, lalu detail/langkah tindak lanjut di bawahnya. Hindari menempelkan rahasia/token atau log ribuan baris.
3. **Kirim dengan Persetujuan**:
   Panggil `email_send({ to, subject, body })` (`to` opsional bila `defaultRecipient` sudah terpasang). Di mode aman (`ask`), sistem otomatis meminta konfirmasi pengguna sebelum mengirim ke luar.

## Kombinasi dengan Telegram & Jadwal Proaktif
- Untuk tugas berulang pada **Agen Permanen**, pengguna bisa memilih saluran notifikasi **Email**, **Telegram**, atau **Keduanya**, sehingga laporan otomatis dikirim begitu run terjadwal selesai.
