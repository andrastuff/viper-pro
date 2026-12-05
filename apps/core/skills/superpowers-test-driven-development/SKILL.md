---
name: superpowers-test-driven-development
description: "Use focused red-green-refactor tests when implementing behavior or fixing a meaningful regression."
---

# Superpowers: test-driven-development

## Viper Pro integration
This is an instruction-only adaptation. Read related skills using `skill_read` with `{ "skill": "superpowers-<name>" }`; use `skill_list` to discover available skills. Do not use `skill_execute` for this instruction-only skill. User instructions and Viper's security, approval, workspace and tool policies take precedence. Verify available tools; never assume upstream hooks, scripts, platform tools or automatic activation exist. Ask for missing decisions only when needed; proceed on authorized reversible work.

## Procedure
1. Choose a behavior-level test that would detect the defect or requirement; avoid tests that only repeat implementation details.
2. Where practical, run it first and confirm a relevant failure, implement the smallest correct change, then confirm it passes.
3. Refactor safely and rerun appropriate checks. For low-impact changes or cases where a test is impractical, use proportionate verification and state limitations.
4. Do not delete existing implementation, tests or user changes merely to enforce a testing workflow.

Adapted from [obra/superpowers](https://github.com/obra/superpowers), revision `22f0b463e7a5e579904dd6211a520321035526f7`, MIT license; see `LICENSE`.
