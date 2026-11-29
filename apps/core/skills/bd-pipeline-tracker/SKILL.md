---
name: bd-pipeline-tracker
description: "Rekap progres prospek/penjualan (Existing, Hot Prospect, Done, kendala) dari laporan harian WhatsApp atau catatan teks ke file spreadsheet XLSX/CSV di output/."
version: 1.1.0
tags: ["sales", "pipeline", "spreadsheet"]
---

# bd-pipeline-tracker SOP

Tujuan: mengekstrak data prospek dari laporan harian grup WhatsApp (atau teks laporan yang diberikan pengguna) ke file rekap `output/bd-pipeline-<YYYY-MM>.xlsx` (atau `.csv`).

## Alur
1. Ambil data laporan dari grup WhatsApp yang diminta pengguna (via bridge/tool WhatsApp atau cache `all-chats-<YYYY-MM-DD>.json`).
2. Ekstrak per tanggal & PIC yang muncul di laporan:
   - Tim, PIC, Target, ACT, ACH (%)
   - Nama Klien/Prospek, Kategori (`Existing`, `Done`, `Hot Prospect`), Nominal, Catatan/Kendala
3. Gunakan Python (`openpyxl` / `pandas` di managed environment) untuk menulis/memperbarui file di `output/`.
4. Publikasikan file hasil dengan `artifact_publish` sebelum menyebutkannya ke pengguna.
5. Jangan mengarang nominal atau status prospek yang tidak tertulis di laporan.
