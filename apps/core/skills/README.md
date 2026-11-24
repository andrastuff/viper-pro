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

## Sub-agent profile (`agent.json`, optional)

A skill may ship one sub-agent profile that Viper can start with `agent_spawn` (PLAN-SUBAGENTS P3). Put `agent.json`
next to `SKILL.md`:

```json
{
  "name": "invoice-reader",
  "description": "reads invoice files and returns a table of totals",
  "instructions": "Read each invoice, extract number, date and total, and report them as a table. Never change files.",
  "tier": "fast",
  "tools": ["os_file_read", "os_directory_list", "os_grep"]
}
```

- `name` defaults to the folder name (lowercase, 2-32 characters, `a-z 0-9 - _`).
- `tier`: `fast`, `balanced`, `deep` or `parent` (same model as the main agent).
- `tools` must be known tool names (Settings → Agent team lists them). Tools that change things (write, edit, shell,
  git checkpoint, ...) require `"writes": true`; such a profile runs as the single writer of a task and its risky actions
  still ask for approval.
- A skill profile never replaces a built-in or a user profile with the same name; an invalid `agent.json` is ignored.
- It appears under Settings → Agent team → From skills and is picked up within a few seconds, without a restart.
