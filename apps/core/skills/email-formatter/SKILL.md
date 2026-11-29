---
name: email-formatter
description: "Rapikan email sebelum dikirim: sapaan, bagian berjudul, bullet bersih (tanpa pemotongan baris acak), penutup, dan signature standar. Menghasilkan teks biasa yang aman untuk Gmail/SMTP dan pratinjau HTML."
version: 2.0.0
tags: ["email", "gmail", "format"]
---

# Email Formatter

Pakai sebelum `gmail_send`, `gmail_create_draft`, atau `email_send`. Skill ini tidak mengirim apa pun.

## Masukan yang dikumpulkan
1. **Penerima dan hubungannya** (atasan, klien, vendor) untuk menentukan nada: formal ("Yth. Bapak/Ibu ..."), semi-formal ("Selamat siang Pak ..."), atau akrab.
2. **Tujuan email** dalam satu kalimat, dan **tindakan yang diminta** dengan tenggatnya.
3. **Poin isi** (fakta, angka, tanggal) yang sudah terverifikasi. Jangan menambah klaim yang tidak diberikan.
4. **Signature** (nama, jabatan, perusahaan, kontak). Tanyakan bila belum diketahui; jangan mengarang. Jangan menambah catatan "dikirim atas nama" atau jejak agen kecuali diminta.

## Alur
1. Susun struktur: sapaan, kalimat pembuka (tujuan), 1-3 bagian berjudul pendek, permintaan tindakan yang jelas, penutup, signature.
2. Jalankan `skill_execute` dengan params JSON:
```
{"subject": "...", "greeting": "Selamat pagi Bu Ani,", "closing": "Terima kasih dan salam,",
 "sections": [{"heading": "Ringkasan", "paragraphs": ["..."], "bullets": ["..."]}],
 "signature": {"name": "", "title": "", "company": "", "contact": "", "note": ""}}
```
3. Hasil: `body` (teks biasa, bullet `•`, signature setelah `--`) dan `html` (pratinjau). Gunakan `body` untuk semua tool kirim.
4. **Periksa** sebelum ditampilkan: subjek spesifik (bukan "Halo"/"Follow up"); permintaan tindakan ada di paragraf pertama atau terakhir; angka, tanggal, nama sesuai sumber; tidak ada `[perlu diisi]` yang tersisa.
5. Tampilkan subjek, penerima, dan isi ke pengguna; kirim hanya setelah disetujui (lewat `email-triage-and-draft` atau `email-smtp`).

## Aturan penulisan
- Satu paragraf atau bullet = satu baris panjang; jangan dipotong manual (klien email membungkus sendiri).
- Heading singkat, maksimal 3-5 bagian; bullet pendek (maks ~20 kata).
- Kalimat aktif, satu gagasan per kalimat. Hindari singkatan internal dan "FYI/ASAP" pada penerima eksternal.
- Bahasa mengikuti penerima. Tanggal ditulis lengkap ("Jumat, 5 Desember 2026"), uang "Rp 12.500.000".
- Jangan menyebut data yang tidak diverifikasi; tulis "sedang kami konfirmasi" bila perlu.

## Contoh subjek yang baik
`Permohonan persetujuan revisi kontrak PT Maju - mohon konfirmasi 5 Des` (bukan `Kontrak`).

## Kasus tepi
- Email sangat panjang: usul memecah (ringkasan di email, rincian sebagai dokumen).
- Banyak penerima dengan kepentingan berbeda: sarankan email terpisah; jangan membocorkan penerima lain di `Cc` tanpa alasan.
- Balasan atas utas: pertahankan konteks dengan merujuk poin yang dijawab, jangan menempel seluruh utas.

## Batas
Tool Gmail dan SMTP hanya mengirim teks biasa; `html` hanya pratinjau dan tidak ikut terkirim. Lampiran tidak didukung.
