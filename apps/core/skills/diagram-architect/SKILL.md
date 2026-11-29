---
name: diagram-architect
description: Buat diagram arsitektur, flowchart, sequence, ERD, atau state diagram Mermaid & SVG yang bersih dan siap pakai.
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
