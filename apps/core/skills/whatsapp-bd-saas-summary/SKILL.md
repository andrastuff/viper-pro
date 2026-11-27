---
name: whatsapp-bd-saas-summary
description: "Rekap harian grup WhatsApp Duluin BD SaaS Daily Report lengkap dengan total nominal Existing & Hot Prospect, deteksi anggota yang belum kirim report, dan draft tag siap kirim."
version: 1.0.0
tags: ["whatsapp", "bd-saas", "summary"]
---

# whatsapp-bd-saas-summary SOP

# Rekap & Tag Grup Duluin BD SaaS Daily Report

Tujuan: menyusun ringkasan harian lengkap grup `Duluin BD SaaS Daily Report` (`120363430992859380@g.us`) dan mendeteksi anggota yang belum mengirim report.

## Alur
1. Baca data chat hari ini dari `$HOME/Library/Application Support/viper-whatsapp/all-chats-<YYYY-MM-DD>.json` (atau jalankan `read_all_today.js` jika belum ada).
2. Ambil seluruh pesan grup `120363430992859380@g.us` tanpa memotong isi pesan.
3. Kelompokkan laporan per tim (BD Satu: Abe & Junet; BD Margin: Wafa; anggota lain jika ada):
   - Target, ACT, ACH (%)
   - Daftar Existing/Done beserta nominal dan totalnya
   - Daftar Hot Prospect beserta nominal dan totalnya
   - Progres To-do & kendala
   - Arahan/info penting hari itu (mis. promo, meeting, produk)
4. Cocokkan pengirim report hari ini dengan daftar anggota wajib report (Cica Hian `6285778057613`, Fachrizal Amri `6282291656163`, Jun `6282119765935`, Wafa Agnia `6285171131583`, abe `6283160701193`).
5. Tampilkan draft summary lengkap + daftar tag ke pengguna.
6. Kirim ke grup **hanya setelah pengguna menyetujui** (gunakan `mentions` dengan ID anggota grup yang valid; hentikan sementara listener `bd_saas_autoreply.js` jika memakai `LocalAuth` yang sama, lalu nyalakan kembali setelah kirim).
