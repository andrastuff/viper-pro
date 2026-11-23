# Viper Pro Skills Directory

Drop any open-source or custom skill folder here. Viper Pro's TypeScript Skill Loader will automatically discover it on startup.

## Structure of a Skill

Each skill is a self-contained directory:

```
skills/
└── <skill-name>/
    ├── SKILL.md            # Metadata (YAML frontmatter) + procedural guidelines
    ├── tool.json           # JSON Schema defining input parameters (optional if defined in SKILL.md)
    ├── scripts/            # Executable code (Python, Bash, Node.js)
    │   └── run.py
    └── references/         # (Optional) Cheatsheets, docs, or template files
```

## Example `SKILL.md`

```markdown
---
name: python-data-plotter
description: Generate interactive Plotly or static Matplotlib charts from CSV/JSON data.
parameters:
  type: object
  properties:
    dataFile: { type: string, description: "Path to data file" }
    chartType: { type: string, enum: ["line", "bar", "scatter"] }
  required: ["dataFile"]
---

# Instructions
1. Inspect data schema first.
2. Call `scripts/plot.py` with parameter JSON.
3. Return the generated chart artifact path to the user.
```
