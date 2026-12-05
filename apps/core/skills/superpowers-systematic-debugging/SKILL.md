---
name: superpowers-systematic-debugging
description: "Investigate a bug, error, failed test or unexpected behavior using evidence and root cause analysis."
---

# Superpowers: systematic-debugging

## Viper Pro integration
This is an instruction-only adaptation. Read related skills using `skill_read` with `{ "skill": "superpowers-<name>" }`; use `skill_list` to discover available skills. Do not use `skill_execute` for this instruction-only skill. User instructions and Viper's security, approval, workspace and tool policies take precedence. Verify available tools; never assume upstream hooks, scripts, platform tools or automatic activation exist. Ask for missing decisions only when needed; proceed on authorized reversible work.

## Procedure
1. Reproduce the issue and capture exact symptoms, scope, recent changes and relevant logs without exposing secrets.
2. Trace the failing data flow and inspect the boundary that first becomes incorrect. Compare a working case.
3. Form a specific hypothesis and use the smallest discriminating check; revise it if evidence disagrees.
4. Implement the root-cause fix, verify the original reproduction and a meaningful regression case, and report remaining uncertainty. Use `superpowers-test-driven-development` where appropriate.

Adapted from [obra/superpowers](https://github.com/obra/superpowers), revision `22f0b463e7a5e579904dd6211a520321035526f7`, MIT license; see `LICENSE`.
