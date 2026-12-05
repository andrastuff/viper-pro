---
name: office-docs
description: Branded documents from one content model - PDF (HTML/CSS printed by Edge/Chrome), DOCX, PPTX, XLSX, CSV, HTML - with swappable themes and editable templates. Every artifact is re-opened and verified.
version: 1.1.0
tags: [documents, pdf, docx, pptx, xlsx, csv, report, branding]
---

# Office documents (themes + templates, not a rigid tool)

1. Read this skill and its schema; pass the exact current revision. `operation: list` shows formats, templates and themes.
2. Content: `title` + `blocks[]`, inline or in a workspace JSON via `contentFile` (preferred for long documents; see
   `examples/duluin-memo.json`). Block types: heading (level 2-3), paragraph, bullets, numbered, table (`rows`, first row is
   the header, optional `widths` in %, `caption`, `sheet` name for XLSX), callout (`variant` info|warn|bad|good, `label`),
   kpis (`items` of {value,label}), quote, image (workspace path), sources, pagebreak. Inline text supports `**bold**`,
   `*italic*` and `[label](https://url)`. Never invent data or sources; state limitations in a callout.
3. Style is data, not code:
   - `theme`: name in `themes/` (`default`, `duluin`) or a workspace `.json` that overrides colors, fonts, page size/margin,
     brand name/logo/footer, `office.docxTemplate`/`office.pptxTemplate` (master files from a designer) and extra `css`.
   - `template`: `memo` or `report` (cover page) in `templates/`, or a workspace `.html` using the same `{{placeholders}}`
     (title, subtitle, kicker, meta, logo, disclaimer, css, body, lang). Per-document `css` overrides anything.
4. `formats` (default `["pdf"]`): pdf, docx, pptx, xlsx, csv, html. PPTX starts sections at level-2 headings and makes
   continuation slides for long text, table rows and each image. Table headers repeat. XLSX/CSV export
   the table blocks (Indonesian thousands like `30.060` become numbers; `81+` stays text). Output goes to
   `outputDir` (default `output/docs`, must stay inside the workspace) as `fileName.<format>`.
5. Result lists each artifact with its verification (PDF pages + extracted text length, slide/sheet counts). Check PPTX
   `warnings` for content that needs visual review. Reopening a file and counting pages/slides does not verify the layout.
   When tools are available, render and inspect representative pages/slides, including long tables and images; report when
   visual inspection was not performed. `partial` means some formats failed: report `errors` honestly.
6. Need a fully custom design? Use managed Python directly and import these modules (`docmodel`, `render_html`,
   `render_office`) or write your own HTML and print it with `render_html.print_pdf`. The skill is a shortcut, not a limit.
7. Requirements: Edge/Chrome/Chromium for PDF (`VIPER_BROWSER_EXECUTABLE` or `browser` overrides), packages from
   `requirements.lock`. Remote images/fonts are blocked by the template CSP; embed assets via theme/workspace paths.
   Execution is an approved native process, not a container sandbox.

## Format limits and quality

- The renderer creates new documents; it does not edit existing DOCX/PPTX/PDF files or preserve tracked changes. For
  editing, choose an appropriate existing tool and validate preservation of the original. Do not overwrite source files.
- Keep slide text concise and split wide or dense tables yourself; automatic continuation preserves rows but cannot
  guarantee every long cell or title fits visually. Inspect `warnings` and the generated slides.
- Word tables repeat their header across pages, images fit the usable page area, and table/image captions are retained.
- PDF and HTML may be requested together; `keepHtml` also retains the intermediate HTML when only PDF was requested.
  PDF text extraction is not OCR and a valid PDF is not proof of readable layout.
- Design and verification guidance was informed by `anthropics/skills` document skills, revision
  `c82f95bc9d46711013adb11f692bcd915f559ce0`. This package uses Viper's own implementation and dependencies.
