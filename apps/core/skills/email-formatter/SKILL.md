---
name: email-formatter
description: "Rapikan email sebelum dikirim: sapaan, bagian berjudul, bullet bersih (tanpa pemotongan baris acak), penutup, dan signature standar."
version: 1.0.0
tags: ["email", "gmail", "format"]
---

# email-formatter SOP

# Email formatter

Pakai sebelum gmail_send, gmail_create_draft, atau email_send.

## Langkah
1. Kumpulkan: penerima, subjek, poin isi, dan signature. Tanyakan signature (nama, jabatan, perusahaan, kontak) bila belum diketahui; jangan mengarang. Jangan menambahkan "dikirim atas nama" atau catatan buatan agen kecuali diminta.
2. Jalankan skill_execute dengan params JSON:
   {"subject": "...", "greeting": "Halo Pak/Bu X,", "closing": "Salam,", "sections": [{"heading": "Judul", "paragraphs": ["..."], "bullets": ["..."]}], "signature": {"name": "", "title": "", "company": "", "contact": "", "note": ""}}
3. Output: `body` (teks biasa, bullet •, signature setelah `--`) dan `html` (preview). Gunakan `body` untuk tool kirim yang hanya menerima teks.
4. Tampilkan subjek, penerima, dan isi ke pengguna, lalu kirim hanya setelah disetujui.

## Aturan
- Satu paragraf atau bullet = satu baris panjang; jangan dipotong manual (klien email yang membungkus).
- Heading singkat, maksimal 3-5 bagian, bullet pendek.
- Bahasa mengikuti penerima; nada sopan dan ringkas.
- Jangan menyebut data yang tidak diverifikasi.

## Batas
Tool Gmail hanya mengirim teks biasa, jadi `html` hanya untuk pratinjau dan tidak ikut terkirim. Tidak bisa melampirkan file.
