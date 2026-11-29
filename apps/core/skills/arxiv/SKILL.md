---
name: arxiv
description: "Search and retrieve academic papers from arXiv by keyword, author, or paper ID without API keys."
version: 2.0.0
tags: [research, arxiv, papers, academic, science, api]
parameters:
  type: object
  properties: {}
---

# arXiv Academic Paper Research

Search and retrieve academic research papers and preprints from arXiv via the free arXiv REST API. Zero dependencies and no API key required.

## Quick Reference

| Action | Command |
|---|---|
| Search papers | `curl -s "https://export.arxiv.org/api/query?search_query=all:QUERY&max_results=5"` |
| Fetch by ID | `curl -s "https://export.arxiv.org/api/query?id_list=2402.03300"` |
| Read PDF / Abstract | Extract content from `https://arxiv.org/abs/<id>` or `https://arxiv.org/pdf/<id>` |

## Search Workflow

Query the API and format results cleanly using Python:

```bash
curl -s "https://export.arxiv.org/api/query?search_query=all:reinforcement+learning&max_results=5&sortBy=submittedDate&sortOrder=descending" | python3 -c "
import sys, xml.etree.ElementTree as ET
ns = {'a': 'http://www.w3.org/2005/Atom'}
root = ET.parse(sys.stdin).getroot()
for i, entry in enumerate(root.findall('a:entry', ns)):
    title = entry.find('a:title', ns).text.strip().replace('\n', ' ')
    arxiv_id = entry.find('a:id', ns).text.strip().split('/abs/')[-1]
    published = entry.find('a:published', ns).text[:10]
    authors = ', '.join(a.find('a:name', ns).text for a in entry.findall('a:author', ns))
    summary = entry.find('a:summary', ns).text.strip()[:200]
    print(f'{i+1}. [{arxiv_id}] {title}')
    print(f'   Authors: {authors} | Date: {published}')
    print(f'   PDF: https://arxiv.org/pdf/{arxiv_id}\n')
"
```

## Menilai relevansi dan kualitas
- Baca abstrak dan bagian hasil dahulu; pastikan klaim utama sesuai pertanyaan pengguna, bukan hanya judulnya.
- arXiv adalah **preprint** (belum tentu telah ditelaah sejawat): sebutkan itu, dan periksa apakah ada versi terbit (DOI/jurnal) dan jumlah revisi (v1, v2, ...).
- Untuk survei topik: urutkan menurut tanggal dan kutipan yang diketahui, sertakan 1-2 makalah survei bila ada.

## Format jawaban
```
[1] Judul - Penulis (tahun) - arXiv:2402.03300 - kategori cs.LG
Inti: 2 kalimat. Metode: 1 kalimat. Hasil kunci: angka dari tabel (bukan klaim abstrak saja).
Keterbatasan yang disebut penulis: ...
```
Gunakan `grounded-citations` untuk format kutipan dan jangan menyimpulkan hasil yang tidak terbaca di makalah.

## Kasus tepi
- Tidak ada hasil: coba sinonim, kategori (`cat:cs.CL`), atau penulis (`au:`); katakan bila tidak ditemukan.
- Batas laju: beri jeda antar permintaan (sekitar 3 detik) dan jangan memanggil paralel.
- PDF tidak terbaca: laporkan, dan jelaskan dari abstrak saja dengan label itu.
