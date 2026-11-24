---
name: arxiv
description: "Search and retrieve academic papers from arXiv by keyword, author, or paper ID without API keys."
version: 1.0.0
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
