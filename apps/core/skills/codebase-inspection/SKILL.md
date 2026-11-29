---
name: codebase-inspection
description: "Inspect codebases for lines of code (LOC), language breakdown, comment ratios, and file counts."
version: 1.1.0
tags: [loc, code-analysis, metrics, inspection, repository]
parameters:
  type: object
  properties:
    path:
      type: string
      description: Target directory to inspect (defaults to current directory).
    format:
      type: string
      enum: [summary, json]
      description: Output format (summary table or json).
    skip:
      type: string
      description: Comma-separated folder names to skip.
---

# Codebase Inspection

Analyze codebases for lines of code (LOC), language distribution, file counts, and code-to-comment ratios using the included `scripts/inspect.py`.

## When to Use

- User asks for lines of code (LOC) count.
- User wants a breakdown of languages in a project.
- User asks about project size, composition, or code-to-comment ratio.
- Preparing project architecture reviews or refactoring estimates.

## Execution

Run the zero-dependency inspection script directly:

```bash
python apps/core/skills/codebase-inspection/scripts/inspect.py [path] [--format=summary|json]
```

Or when running against a specific project root:

```bash
python apps/core/skills/codebase-inspection/scripts/inspect.py . --skip=".git,node_modules,dist,build,coverage"
```

## Interpreting Output

- **Language**: Detected programming or markup language.
- **Files**: Total files matching that language.
- **Code**: Actual executable or declarative lines.
- **Comments**: Comment lines.
- **Blank**: Empty lines.
- **Total**: Total line count.

## Cara membaca hasil
- **Rasio komentar** sangat rendah pada kode kompleks, atau sangat tinggi karena berkas hasil generate/vendored, perlu dilihat bersama jenis berkas.
- **Bahasa dominan** menunjukkan di mana risiko terkonsentrasi; bandingkan dengan tim dan peralatan yang ada.
- Pangkas `skip` untuk `node_modules`, `dist`, `.next`, `.venv`, berkas lock; jika tidak, angka menyesatkan.

## Format laporan
```
Total: 48.210 baris kode di 412 berkas (tanpa node_modules/dist)
TypeScript 71% | Markdown 12% | Python 6% | lainnya 11%
Berkas terbesar: apps/core/src/... (298 baris) | Rasio komentar: 7%
Catatan: 4 berkas hasil generate dikecualikan
```
Sebutkan folder yang dilewati dan tanggal pengukuran, karena angka berubah.

## Kasus tepi
- Monorepo: laporkan per paket (`apps/core`, `apps/ui`) selain total.
- Berkas biner/sangat besar dilewati otomatis; sebut jumlahnya.
- Permintaan "seberapa sehat kode ini?": LOC saja tidak cukup; tawarkan `code-security-audit` atau `simplify-code`.
