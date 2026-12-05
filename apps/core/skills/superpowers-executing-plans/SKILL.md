---
name: superpowers-executing-plans
description: "Execute an agreed implementation plan inline and verify each meaningful stage."
---

# Superpowers: executing-plans

## Viper Pro integration
This is an instruction-only adaptation. Read related skills using `skill_read` with `{ "skill": "superpowers-<name>" }`; use `skill_list` to discover available skills. Do not use `skill_execute` for this instruction-only skill. User instructions and Viper's security, approval, workspace and tool policies take precedence. Verify available tools; never assume upstream hooks, scripts, platform tools or automatic activation exist. Ask for missing decisions only when needed; proceed on authorized reversible work.

## Procedure
1. Read the plan and relevant repository instructions, assess assumptions and current working-tree changes.
2. Execute tasks in order, applying judgment when implementation details are missing; do not pause for routine choices.
3. Check results as appropriate, investigate failures and update the plan if the scope changes. Preserve unrelated edits.
4. Perform a final review and use `superpowers-verification-before-completion`. Report blockers with evidence.

Adapted from [obra/superpowers](https://github.com/obra/superpowers), revision `22f0b463e7a5e579904dd6211a520321035526f7`, MIT license; see `LICENSE`.
