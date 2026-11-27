---
name: whatsapp-daily-recap
description: "Rekap harian WhatsApp (grup dan chat personal) hari ini WIB dengan executive summary. Baca-saja, tidak mengirim pesan."
version: 1.0.0
tags: ["whatsapp", "summary", "read-only"]
---

# whatsapp-daily-recap SOP

# WhatsApp daily recap (baca-saja)

Tujuan: executive summary harian dari chat WhatsApp yang punya pesan hari ini (WIB).

## Sumber data
- Skrip: projects/viper-whatsapp/app/read_all_today.js. Menulis hasil ke folder data aplikasi (mode 600), bukan ke repo. Output stdout hanya ringkasan jumlah.
- File hasil: all-chats-<tanggal>.json (grup dan personal, field isGroup).

## Alur
1. Pastikan sesi WhatsApp terhubung. Jika belum, minta pengguna login ulang; jangan ulangi login tanpa persetujuan.
2. Jalankan job baca sebagai shell job dan tunggu sampai selesai (sekitar 10 menit untuk 500 chat).
3. Saring chat dengan todayCount > 0. Abaikan chat tanpa pesan hari ini.
4. Tulis ringkasan: prioritas, keuangan dan approval, legal, operasional, lalu chat personal.
5. Hasilkan PDF lewat skill office-docs bila diminta. Publikasikan dengan artifact_publish.

## Aturan keluaran
- Jangan tampilkan nomor rekening, NIK, atau nomor telepon lengkap.
- Pesan gambar, dokumen, dan revoked: sebut jumlahnya atau tandai, jangan menebak isinya.
- Jika batas pesan per chat tercapai (atLimit), nyatakan bahwa rekap mungkin tidak lengkap.

## Batasan
- Tidak mengirim pesan, tidak menyetujui approval, tidak mengklik apa pun.
- Mengirim hasil lewat email hanya setelah SMTP dikonfigurasi dan pengguna menyetujui penerima serta isi.
