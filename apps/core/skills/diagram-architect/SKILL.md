---
name: diagram-architect
description: Buat diagram arsitektur, flowchart, sequence, ERD, atau state diagram Mermaid & SVG yang bersih dan siap pakai.
version: 1.2.0
tags: [diagram, mermaid, architecture, docs]
---

# Diagram Architect

Gunakan skill ini saat pengguna meminta visualisasi alur sistem, arsitektur, database schema (ERD), atau sequence diagram.

## Aturan Pembuatan
1. **Gunakan sintaks Mermaid standar yang valid:**
   - `flowchart LR` / `flowchart TD`, `sequenceDiagram`, `erDiagram`, `stateDiagram-v2`, `classDiagram`.
   - Kutip label node yang memakai tanda kurung atau karakter khusus: `id["Label (Detail)"]`.
2. **Simpan & publikasikan jika diminta file:**
   - Simpan diagram ke `output/<nama>-diagram.md` (atau render SVG/PNG via Python jika diminta gambar), lalu panggil `artifact_publish`.
3. **Verifikasi keterbacaan:** jaga jumlah node per diagram tetap fokus (maks ~15–20 node; pecah menjadi sub-diagram bila kompleks).

## Pilih jenisnya
- Alur proses atau keputusan: `flowchart`. Interaksi antar komponen berurutan waktu: `sequenceDiagram`. Tabel dan relasi: `erDiagram`. Siklus status: `stateDiagram-v2`. Struktur kelas/modul: `classDiagram`.
- Butuh tampilan arsitektur bergaya poster (cloud, layanan, database) berupa HTML/SVG mandiri: pakai skill `architecture-diagram`. Mermaid di sini untuk diagram yang ringkas dan mudah diedit.

## Dasarkan pada fakta
- Untuk diagram sistem yang ada, baca kodenya dulu (`os_grep`, `os_file_read`) dan gambar yang benar-benar ada, bukan yang ideal. Tandai bagian yang rencana dengan garis putus-putus atau catatan "(rencana)".
- Beri judul dan legenda singkat bila memakai warna atau garis putus-putus.

## Periksa sebelum diserahkan
- Sintaks valid (tidak ada label berkurung tanpa kutip, id duplikat, panah tanpa tujuan).
- Satu diagram menjawab satu pertanyaan; pecah bila lebih dari ~20 node.
- Nama node memakai istilah yang sama dengan kode atau dokumen pengguna.
- Sertakan teks Mermaid mentahnya di jawaban agar bisa diedit, selain file yang dipublikasikan.

## Contoh
Permintaan: "Gambar alur login Viper".
```mermaid
sequenceDiagram
  participant B as Browser
  participant U as UI (Next.js)
  participant C as Core
  B->>U: POST /api/auth/login
  U->>C: POST /api/pro/auth/login
  C-->>U: token sesi
  U-->>B: cookie HttpOnly
```
Setelah dibuat: baca ulang terhadap kode (`os_grep` rute login), pastikan setiap panah ada nyatanya, simpan `output/login-diagram.md`, dan publikasikan.

## Kasus tepi
- Diagram tidak ter-render: kemungkinan label berkurung tanpa kutip atau id duplikat; perbaiki dan uji ulang.
- Sistem sangat besar: buat diagram konteks lalu sub-diagram per area.
- Butuh tampilan poster bertema gelap: `architecture-diagram`.
