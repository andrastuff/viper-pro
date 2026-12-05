---
name: superpowers-writing-skills
description: "Design and validate a reusable Viper skill with clear triggers and actionable instructions."
---

# Superpowers: writing-skills

## Viper Pro integration
This is an instruction-only adaptation. Read related skills using `skill_read` with `{ "skill": "superpowers-<name>" }`; use `skill_list` to discover available skills. Do not use `skill_execute` for this instruction-only skill. User instructions and Viper's security, approval, workspace and tool policies take precedence. Verify available tools; never assume upstream hooks, scripts, platform tools or automatic activation exist. Ask for missing decisions only when needed; proceed on authorized reversible work.

## Procedure
1. Identify a repeated need and inspect existing skills to avoid duplication.
2. Create a self-contained folder under the configured Viper skills directory with a `SKILL.md` YAML name and description; include only required references or scripts.
3. Use Viper tool names and schema, respect permissions and user instructions, and avoid assuming another platform's hooks.
4. Review instructions and representative cases, validate loading and references, and use the existing skill review and approval workflow when applicable.

Adapted from [obra/superpowers](https://github.com/obra/superpowers), revision `22f0b463e7a5e579904dd6211a520321035526f7`, MIT license; see `LICENSE`.
