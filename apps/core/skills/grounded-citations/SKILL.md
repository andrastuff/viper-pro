---
name: grounded-citations
description: "Ground answers and research documents in cited, verifiable sources with Perplexity-style inline numbers [1] and sources ledger."
version: 1.2.0
tags: [research, citations, grounding, sources, verification]
parameters:
  type: object
  properties: {}
---

# Grounded Citations

Every claim taken from an outside source gets an inline numbered citation `[n]` and a `Sources:` list, Perplexity-style. The included ledger script `scripts/sources.py` owns the `url -> [n]` mapping so citation numbers and URLs come directly from retrieval, never from memory hallucinations.

For high-stakes research reports and deliverables, the ledger doubles as a fact-checking chain: verbatim quotes are attached to each source and `verify --evidence` checks that every cited source contains verified supporting text.

## When to Use

Use whenever an answer or artifact rests on information fetched from external sources:
- Research questions, market comparisons, news summaries, or technical surveys.
- Any deliverable written to disk quoting external sources (reports, briefs, documentation).
- Fact-finding where the user needs verifiable links to audit claims.

## Workflow

```bash
S="apps/core/skills/grounded-citations/scripts/sources.py"

# 1. Start a clean ledger
python3 "$S" reset

# 2. Register retrieved sources immediately after fetching
python3 "$S" add "https://example.com/source-a" --title "Source A Title"
python3 "$S" add "https://example.com/source-b" --title "Source B Title"

# 3. View registered sources
python3 "$S" list

# 4. Render Sources markdown block
python3 "$S" render

# 5. Verify citations in a draft document
python3 "$S" verify draft.md
```

## Inline Citation Rules

1. Place `[n]` immediately after the sentence or claim that the source supports.
2. Multiple sources for a single sentence: `[1][2]`.
3. At the end of the response or artifact, output the rendered `## Sources` block.
4. For different target formats (e.g. Markdown, Docx, LaTeX, PPTX), refer to `references/citation-formats.md`.


## Pitfalls
- Di Windows PowerShell (win32), jangan gunakan sintaks bash (`S="..."` atau `python3 "$S"`). Gunakan `$S = "apps/core/skills/grounded-citations/scripts/sources.py"; python $S ...` atau `py $S ...`.