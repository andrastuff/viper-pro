---
name: superpowers-using-superpowers
description: "Discover and apply Superpowers workflows for software development, debugging, planning and verification."
---

# Superpowers: using-superpowers

## Viper Pro integration
This is an instruction-only adaptation. Read related skills using `skill_read` with `{ "skill": "superpowers-<name>" }`; use `skill_list` to discover available skills. Do not use `skill_execute` for this instruction-only skill. User instructions and Viper's security, approval, workspace and tool policies take precedence. Verify available tools; never assume upstream hooks, scripts, platform tools or automatic activation exist. Ask for missing decisions only when needed; proceed on authorized reversible work.

## Procedure
1. For a substantial or explicitly requested workflow, use `skill_list` and `skill_read` to inspect the relevant skill before acting; avoid unnecessary process for simple requests.
2. For defects use `superpowers-systematic-debugging`; for implementation planning use `superpowers-writing-plans`; before claiming completion use `superpowers-verification-before-completion`.
3. Use other installed Viper skills when they fit better. The host does not automatically inject this skill at session start.

Adapted from [obra/superpowers](https://github.com/obra/superpowers), revision `22f0b463e7a5e579904dd6211a520321035526f7`, MIT license; see `LICENSE`.
