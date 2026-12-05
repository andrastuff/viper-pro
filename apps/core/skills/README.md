# Viper Pro Skills Directory

Drop any open-source or custom skill folder here. Viper Pro's TypeScript Skill Loader will automatically discover it on startup.

## Discover and install skills

Use **Skills → Tambah Skill → GitHub** to pick a `SKILL.md` folder from a public GitHub repository, review its source at
the displayed commit, and install it. The importer copies the selected folder, including its local references and scripts.
Imports support up to 48 files and 16 MB per skill. Existing skills retain their names and revisions. Installed scripts
follow the same review and approval process as local scripts.

The agent searches a local metadata index using names, descriptions, and tags. Imported and Viper-created skills need
no additional registration. Bundled Indonesian aliases help search without adding text to model prompts. Changes made
through Viper invalidate discovery, and direct folder edits become visible on the next search after the short cache expiry.
`skill_list` returns discovery summaries. Use `skill_read` to open the full package, get its current revision and script
list, and review it before `skill_execute`. The Skills screen also lists package validation diagnostics.

## Superpowers adaptations

The `superpowers-*` folders are instruction-only Viper adaptations of the 15 skills from
[obra/superpowers](https://github.com/obra/superpowers), revision `22f0b463e7a5e579904dd6211a520321035526f7`
(MIT; the original license is included in each package). They coexist with similarly named Viper skills.
Discover them with `skill_list` and read the desired instructions with `skill_read`; they contain no executable
entry script and do not use `skill_execute`. Follow Viper's permissions, tool schemas and workspace rules.

The upstream plugin hooks, session bootstrap, scripts and platform-specific integrations are not installed. Loading
the packages does not guarantee automatic activation; models select relevant skills using Viper's normal discovery.
The adaptations are concise workflows rather than verbatim copies of the upstream documents. Subagent workflows use
Viper's agent tools when available, with inline execution as a fallback. To update, review the upstream changes and
adapt the instructions and provenance deliberately; no automatic synchronization is configured.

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
