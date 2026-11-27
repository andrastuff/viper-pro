---
name: email-triage-and-draft
description: "Pilah email Gmail terbaru menjadi kategori butuh tindakan vs notifikasi/newsletter, lalu siapkan draft balasan di Gmail untuk ditinjau pengguna."
version: 1.0.0
tags: ["email", "gmail", "triage", "assistant"]
---

# email-triage-and-draft SOP

# Pilah Email & Siapkan Draft Balasan

Tujuan: menyaring email masuk yang butuh tindakan dan menyiapkan draft balasan di Gmail.

## Alur
1. Cari email terbaru (`gmail_search`, mis. `newer_than:2d` atau `is:unread`).
2. Kelompokkan menjadi:
   - **Butuh Balasan / Tindakan** (baca isi lengkap dengan `gmail_read`)
   - **Notifikasi Transaksi / Sistem** (ringkas 1 baris)
   - **Newsletter / Promo** (abaikan atau ringkas singkat)
3. Untuk email yang butuh balasan, susun saran balasan singkat dan profesional (gunakan gaya `email-formatter`).
4. Tampilkan daftar email + saran balasan ke pengguna. Buat draft (`gmail_create_draft`) atau kirim (`gmail_send`) **hanya setelah pengguna menyetujui** penerima, subjek, dan isinya.
