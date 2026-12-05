---
name: superpowers-writing-plans
description: "Break down a substantial implementation into a reviewable plan with concrete changes and verification."
---

# Superpowers: writing-plans

## Viper Pro integration
This is an instruction-only adaptation. Read related skills using `skill_read` with `{ "skill": "superpowers-<name>" }`; use `skill_list` to discover available skills. Do not use `skill_execute` for this instruction-only skill. User instructions and Viper's security, approval, workspace and tool policies take precedence. Verify available tools; never assume upstream hooks, scripts, platform tools or automatic activation exist. Ask for missing decisions only when needed; proceed on authorized reversible work.

## Procedure
1. Inspect existing code and user constraints; define the desired behavior, boundaries and risks.
2. Break the work into ordered, independently verifiable tasks with relevant paths, dependencies and checks. Keep the plan proportional to complexity.
3. Use an existing requested plan location or project conventions; do not create unsolicited documents for small changes.
4. Continue implementing authorized work using `superpowers-executing-plans` or `superpowers-subagent-driven-development` where suitable.

Adapted from [obra/superpowers](https://github.com/obra/superpowers), revision `22f0b463e7a5e579904dd6211a520321035526f7`, MIT license; see `LICENSE`.
