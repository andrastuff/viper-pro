---
name: whatsapp-bd-saas-summary
description: "Rekap harian grup WhatsApp laporan tim/sales lengkap dengan total nominal prospek/penjualan, deteksi anggota yang belum kirim report, dan draft tag siap kirim."
version: 1.1.0
tags: ["whatsapp", "sales", "summary"]
---

# whatsapp-bd-saas-summary SOP

Tujuan: menyusun ringkasan harian lengkap dari grup WhatsApp laporan yang diminta pengguna dan mendeteksi anggota yang belum mengirim laporan.

## Alur
1. Ambil data chat hari ini dari bridge WhatsApp aktif atau cache `all-chats-<YYYY-MM-DD>.json` bila tersedia.
2. Cocokkan nama/ID grup sesuai permintaan pengguna secara dinamis (jangan mengasumsikan ID grup tertentu).
3. Kelompokkan laporan per tim/PIC yang muncul di pesan:
   - Target, ACT, ACH (%)
   - Daftar deal/prospek selesai beserta nominal dan totalnya
   - Daftar Hot Prospect beserta nominal dan totalnya
   - Progres To-do & kendala
   - Arahan atau info penting hari itu
4. Jika pengguna menyediakan daftar anggota wajib lapor (atau ada di konfigurasi grup), deteksi siapa yang belum mengirim report hari ini.
5. Tampilkan draft summary lengkap + daftar tag ke pengguna.
6. Kirim ke grup **hanya setelah pengguna menyetujui** (pastikan listener `LocalAuth` tidak bentrok saat mengirim).
