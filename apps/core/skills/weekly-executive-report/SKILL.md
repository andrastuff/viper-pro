---
name: weekly-executive-report
description: "Gabungkan capaian BD SaaS, status pipeline, isu eskalasi, dan progres legal/finance menjadi satu laporan mingguan direksi (PDF/PPTX) di output/ siap rapat Board Member."
version: 1.0.0
tags: ["executive", "report", "weekly", "office-docs"]
---

# weekly-executive-report SOP

# Laporan Mingguan Direksi

Tujuan: menyusun laporan eksekutif mingguan dalam format PDF atau PPTX di `output/`.

## Alur
1. Kumpulkan data terverifikasi dari:
   - Rekap BD SaaS & pipeline (`bd-pipeline-tracker` / `all-chats-*.json`)
   - Isu eskalasi & operasional (`whatsapp-escalation-radar`)
   - Progres legal, finance, dan investasi (`Duluin - Legal, Accounting & Tax`, `Duluin DG - Finance`, `Duluin - Investment`)
2. Susun struktur laporan:
   - **Executive Summary** (3–5 poin utama)
   - **Kinerja BD SaaS** (Target vs ACT vs ACH, nilai Existing & Hot Prospect)
   - **Operasional, Legal & Finance** (highlight & blocker)
   - **Keputusan yang Dibutuhkan Direksi**
3. Gunakan skill `office-docs` untuk menghasilkan PDF atau PPTX di `output/`, buka ulang/verifikasi hasilnya, lalu publikasikan dengan `artifact_publish`.
4. Jangan mengarang angka atau status yang tidak ada di sumber data.
