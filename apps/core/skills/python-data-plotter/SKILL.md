---
name: python-data-plotter
description: Analyze real CSV/JSON/JSONL or inline records with statistics, correlation, linear regression and polished charts. Produces typed interactive UI charts plus a publication PNG without localhost URLs.
version: 2.0.0
tags: [python, analytics, statistics, visualization]
---

# Python analysis and visualization

1. Read this skill and its schema before executing. Pass the exact current revision.
2. Require real `data` records or a workspace-relative `dataFile`. Never invent a sample dataset.
3. Use `operation: summary` to inspect columns, missing values and numeric statistics. Pick explicit
   `x`/`y` columns when ambiguous. Invalid columns fail rather than silently choosing another.
4. Chart operations: bar, line, area, pie, scatter and histogram. Multiple `y` columns support up
   to four series. `groupBy`/`aggregation` make summarization explicit; histogram counts the full
   available dataset. Large plots are sampled/capped and report how much was plotted.
5. `operation: correlation` gives a Pearson matrix and heatmap. `operation: regression` fits a
   simple numeric linear model with confidence interval and a scatter/fit plot. Correlation and
   regression do not prove causation; do not describe extrapolation as a verified prediction.
6. Runtime reads at most10MB/100000 rows; summaries apply to loaded rows and report any source cap.
   Numeric missing/nonfinite values are excluded explicitly and counts are included.
7. PNG output is workspace-relative under `output/charts`; optional `outputPath` must stay inside
   the workspace. No network requests or remote URL data sources are supported by this skill.
8. UI renders the returned `charts` automatically, in full-page and embed. Explain insights and
   limitations concisely. Never copy JSON, base64, HTML, local filesystem links or localhost URLs
   into the answer to make a graph appear.
9. Dependencies: use Pro's configured Python or local `.venv`, installed from `requirements.lock`.
   Skill execution is an approved native process; it is not a container sandbox.
