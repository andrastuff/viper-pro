---
name: architecture-diagram
description: "Generate dark-themed standalone HTML/SVG technical architecture diagrams for systems, microservices, and cloud infra."
version: 1.1.0
tags: [architecture, diagrams, svg, html, visualization, infrastructure, cloud]
parameters:
  type: object
  properties: {}
---

# Architecture Diagram Skill

Generate professional, dark-themed technical architecture diagrams as standalone HTML files with inline SVG graphics. No external tools, no API keys, no rendering libraries — just write the HTML file and open it in a browser.

## Scope

**Best suited for:**
- Software system architecture (frontend / backend / database layers)
- Cloud infrastructure (VPC, regions, subnets, managed services)
- Microservice / service-mesh topology
- Database + API maps, deployment diagrams
- Modern tech infrastructure with a dark, grid-backed aesthetic

## Workflow

1. Identify system architecture components, data flows, and boundaries.
2. Generate the HTML file following the design system below.
3. Save using `os_file_write` to an `.html` file (e.g. `./docs/architecture.html`).
4. User can open in any browser — works completely offline with zero dependencies.

## Design System & Visual Language

### Color Palette (Semantic Mapping)

| Component Type | Fill (rgba) | Stroke (Hex) |
| :--- | :--- | :--- |
| **Frontend / Client** | `rgba(8, 51, 68, 0.4)` | `#22d3ee` (cyan-400) |
| **Backend / Service** | `rgba(6, 78, 59, 0.4)` | `#34d399` (emerald-400) |
| **Database / Store** | `rgba(76, 29, 149, 0.4)` | `#a78bfa` (violet-400) |
| **Cloud / Infra** | `rgba(120, 53, 15, 0.3)` | `#fbbf24` (amber-400) |
| **Security / Auth** | `rgba(136, 19, 55, 0.4)` | `#fb7185` (rose-400) |
| **Message Queue / Bus** | `rgba(251, 146, 60, 0.3)` | `#fb923c` (orange-400) |
| **External / Third-Party** | `rgba(30, 41, 59, 0.5)` | `#94a3b8` (slate-400) |

### Background & Grid

- **Canvas Background:** Slate-950 (`#020617`) with a subtle 40px grid pattern
- **Typography:** System monospace or JetBrains Mono: 12px (Names), 9px (Sublabels), 8px (Annotations)

```svg
<!-- Background Grid Pattern -->
<pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
  <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#1e293b" stroke-width="0.5"/>
</pattern>
```

### Component Rendering

Components are rounded rectangles (`rx="6"`) with 1.5px strokes. Use a double-rect masking technique:
1. Draw an opaque background rect (`#0f172a`)
2. Draw the semi-transparent styled rect on top
3. Draw arrows in the background layer so arrow paths do not overlap component text.

## Validasi sebelum diserahkan
- Setiap komponen yang digambar benar-benar ada di sistem (cek kode/konfigurasi); komponen rencana diberi garis putus-putus dan label "(rencana)".
- Panah menunjukkan arah aliran data/permintaan yang benar; tidak ada panah yang menimpa teks.
- Legenda warna ada bila memakai lebih dari tiga jenis komponen; judul menyebut sistem, versi/tanggal.
- File HTML dibuka tanpa dependensi eksternal (periksa bahwa tidak ada `<script src>`/`<link>` ke CDN).

## Kasus tepi
- Sistem sangat besar: pecah menjadi beberapa diagram (konteks, kontainer, detail komponen) dan tautkan.
- Butuh diagram yang mudah diedit atau disisipkan ke dokumen: pakai `diagram-architect` (Mermaid).

## Skill terkait
`diagram-architect`, `codebase-inspection`, `office-docs`.
