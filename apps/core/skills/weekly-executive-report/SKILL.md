---
name: weekly-executive-report
description: "Susun laporan mingguan direksi (PDF/PPTX) dari data terverifikasi: ringkasan eksekutif, kinerja penjualan (target vs aktual), operasional/legal/keuangan, risiko, dan keputusan yang dibutuhkan. Tanpa angka karangan."
version: 2.0.0
tags: ["executive", "report", "weekly", "office-docs"]
---

# Laporan Mingguan Direksi

## Kapan dipakai
"Buat laporan mingguan untuk direksi/Board", "siapkan bahan rapat Senin". Untuk review pribadi pakai `weekly-review-planning`; untuk briefing harian pakai `daily-briefing-morning`.

## Prinsip
Setiap angka dan klaim harus punya sumber. Direksi membaca ringkasan dulu: halaman pertama harus cukup berdiri sendiri. **Jangan mengarang angka atau status yang tidak ada di sumber.** Bagian tanpa data ditulis "tidak ada data minggu ini", bukan diisi.

## Alur
1. **Tetapkan periode** (Senin-Minggu, WIB) dan audiens. Tanyakan hanya bila tidak jelas.
2. **Kumpulkan data terverifikasi:**
   - Penjualan dan pipeline: `bd-pipeline-tracker` (rekap xlsx) atau `all-chats-*.json`.
   - Isu dan eskalasi: `whatsapp-escalation-radar`.
   - Keuangan: `finance-cashflow-cfo` (kas, runway), `invoice-chase` (aging piutang), `finance-transfer-reconciler`.
   - Pajak/legal: `tax-compliance-id`, `legal-notaris-ahu`, kontrak dari `document-to-action-items`.
   - Tindak lanjut tertunda: `reminder-and-followup-tracker`.
   Catat tanggal pengambilan tiap sumber; data lebih dari seminggu ditandai usang.
3. **Bandingkan dengan minggu lalu dan target.** Hitung selisih dengan rumus, bukan perkiraan: ACT vs Target, ACH %, perubahan kas, perubahan piutang >60 hari.
4. **Susun struktur:**
   1. **Ringkasan eksekutif** (3-5 poin: apa yang baik, apa yang buruk, apa yang perlu keputusan).
   2. **Kinerja penjualan** (Target, ACT, ACH, Existing, Hot Prospect, deal selesai, 3 prospek terbesar).
   3. **Keuangan** (kas, runway, piutang, kewajiban jatuh tempo).
   4. **Operasional, legal, pajak** (sorotan dan blocker).
   5. **Risiko** (maks 5, dengan dampak dan pemilik).
   6. **Keputusan yang dibutuhkan direksi** (tiap butir: opsi, rekomendasi, batas waktu).
   7. **Lampiran** (tabel rinci, asumsi, sumber).
5. **Hasilkan dokumen** dengan skill `office-docs` (PDF atau PPTX di `output/`), buka ulang dan verifikasi: halaman tidak terpotong, tabel terbaca, angka sama dengan sumber. Publikasikan dengan `artifact_publish`.
6. **Pernyataan kualitas data** di akhir: sumber yang tidak tersedia, asumsi, dan angka yang belum diverifikasi.

## Aturan keras
- Angka yang tidak bisa ditelusuri tidak boleh masuk halaman utama; taruh di lampiran dengan label "belum diverifikasi".
- Data sensitif (gaji per orang, rekening, data klien pribadi) tidak masuk laporan; gunakan agregat.
- Mengirim laporan ke direksi hanya setelah pengguna menyetujui isi dan penerima.
- Jangan menyembunyikan kabar buruk; tulis jelas dengan dampak dan rencana.

## Format keluaran (halaman 1)
Judul, periode, tanggal data. Lima poin ringkasan. Satu tabel KPI (metrik, minggu ini, minggu lalu, target, status).

## Kasus tepi
- Sumber utama tidak tersedia: terbitkan versi parsial yang diberi tanda jelas, bukan menunda diam-diam.
- Angka dua sumber bertentangan: tampilkan keduanya dengan sumbernya dan minta pengguna menentukan.

## Skill terkait
`office-docs`, `bd-pipeline-tracker`, `finance-cashflow-cfo`, `invoice-chase`, `whatsapp-escalation-radar`.
