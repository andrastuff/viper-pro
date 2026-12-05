---
name: security-report-pdf
description: "Bangun laporan PDF keamanan/audit dengan format baku (cover, daftar isi otomatis, header/footer, bab bernomor, tabel temuan) dari data JSON; menolak data berisi secret dan wajib ada bab keterbatasan."
version: 1.1.0
tags: ["pdf", "report", "security", "audit", "template"]
---

# security-report-pdf

Pakai setiap kali membuat laporan PDF audit/insiden keamanan. Format selalu sama: **cover**, **Daftar Isi otomatis** (nomor halaman + bookmark PDF), header/footer di setiap halaman, bab bernomor. Jangan membuat template PDF baru untuk laporan keamanan; pakai skrip ini.

## Alur
1. Siapkan environment: `python_environment_prepare(project, ["reportlab", "pymupdf"])` dan pakai `revision` yang dikembalikan.
2. Jika mengacu pada audit `server-security-audit`, baca `projects/<proyek>/findings-<host>.json` sebagai sumber angka & bukti (`sumber_baris`). Salin `references/example.json`, isi hanya dari bukti terverifikasi.
3. Jalankan: `python scripts/build_report.py --data data.json --out output/Laporan_....pdf`
4. **Verifikasi teks semua halaman (wajib):** jalankan `python scripts/check_report.py --pdf output/Laporan_....pdf --data data.json` sampai `"ok": true` (tidak ada halaman kosong, teks masuk margin 2 cm atau keluar halaman, teks saling tumpang tindih, atau judul bab/nomor halaman Daftar Isi tidak cocok dengan bookmark).
5. **Inspeksi visual sampel (montase):** render 2–9 halaman sampel (cover, daftar isi, tabel terlebar, halaman akhir) pada `dpi=60` dengan PyMuPDF lalu panggil `os_image_read({ paths: [...] })` dalam satu panggilan montase sebelum `artifact_publish`. Laporkan metode verifikasi (*"teks diperiksa N halaman lewat check_report.py, gambar dilihat halaman X"*); jangan klaim halaman yang belum diperiksa.
6. `artifact_publish` file PDF; sebut nama file saja.

## Struktur data (JSON)
- Level atas: `title`, `subtitle`, `subtitle2`, `accent` (`green`|`red`|`amber`; merah untuk insiden), `header` (teks bar atas), `classification`, `author`, `meta` (daftar pasangan [label, nilai] di cover), `sections`.
- `sections`: daftar `{title, blocks}`. Judul bab ditulis bernomor: `"1. Ringkasan Eksekutif"` (jadi H1 di daftar isi).
- Tipe `blocks`: `p`, `h2`, `bullets` (`items`), `box` (`text`, `tone` red|amber|green), `table` (`head`, `rows`, `widths` dalam cm, jumlah sekitar 17), `severity_summary` (`rows` [[TINGKAT, jumlah, ringkasan]]), `findings` (`items` dengan id, severity KRITIS|TINGGI|SEDANG|RENDAH, evidence, impact, fix), `code`, `spacer`.
- Teks boleh memakai `&lt;b&gt;`, `&lt;i&gt;`, `&lt;br/&gt;`.

## Urutan bab baku
1 Ringkasan Eksekutif (hasil utama, kotak tindakan wajib, ringkasan tingkat) - 2 Ruang Lingkup dan Metode - 3.. isi (insiden / hasil audit per area) - Daftar Temuan - Rencana Tindakan (P0/P1/P2 + target) - Lampiran (mis. IOC) - **Cakupan dan Keterbatasan** (wajib).

## Aturan isi (dijaga skrip dan wajib dipatuhi)
- Skrip **menolak** data yang tampak berisi secret (blok PEM, `password=...`/`"password": "..."`, kredensial di URL `user:pass@`, Bearer, JWT, token GitHub/Slack/`sk-`, AWS key) dan menyebut jenis serta lokasi JSON-nya, tanpa nilainya. Laporan hanya memuat nama, lokasi, izin file, status. Nilai yang disamarkan (`***MASKED***`, `<redacted>`, `${VAR}`) boleh. Jangan menyalin nilai rahasia.
- Skrip **menolak** bila tidak ada bab berjudul "Cakupan dan Keterbatasan" / "Limitations".
- Pisahkan **terbukti** dari **dugaan**. Tulis jujur apa yang belum diperiksa, status PARTIAL / output terpotong, dan bahwa audit adalah snapshot satu waktu yang tidak membuktikan server aman.
- Setiap temuan: bukti (tanpa secret), dampak dan prasyarat, tingkat, risiko jika dibiarkan, saran, bukan sekadar daftar.
- Angka di laporan harus berasal dari output yang benar-benar dibaca. Jika audit terpotong, jangan menyajikan hitungan sebagai total pasti.

## Pitfall yang sudah terjadi
- Template baru yang sederhana membuat laporan tampil berbeda dari laporan sebelumnya; pengguna menegur. Selalu pakai skill ini.
- Kolom "Tingkat" yang terlalu sempit memotong kata (SEDANG/RENDAH); lebar baku 1.8 cm sudah dipakai di blok `findings`.
- Daftar isi butuh dua kali build; skrip memakai `multiBuild` otomatis.
- Font: Arial/Liberation dicari otomatis; bila tidak ada, jatuh ke Helvetica (karakter non-Latin bisa salah).
