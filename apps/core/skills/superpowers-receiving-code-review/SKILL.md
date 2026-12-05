---
name: superpowers-receiving-code-review
description: "Evaluate and respond to code review feedback with evidence."
---

# Superpowers: receiving-code-review

## Viper Pro integration
This is an instruction-only adaptation. Read related skills using `skill_read` with `{ "skill": "superpowers-<name>" }`; use `skill_list` to discover available skills. Do not use `skill_execute` for this instruction-only skill. User instructions and Viper's security, approval, workspace and tool policies take precedence. Verify available tools; never assume upstream hooks, scripts, platform tools or automatic activation exist. Ask for missing decisions only when needed; proceed on authorized reversible work.

## Procedure
1. Read each finding and understand the claimed failure and intended behavior.
2. Reproduce or inspect the relevant code; do not blindly apply a suggestion that conflicts with requirements or evidence.
3. Fix valid findings, run focused checks, and explain disagreements or unresolved points with concrete reasoning.

Adapted from [obra/superpowers](https://github.com/obra/superpowers), revision `22f0b463e7a5e579904dd6211a520321035526f7`, MIT license; see `LICENSE`.
