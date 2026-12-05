---
name: superpowers-diagnosing-superpowers
description: "Diagnose why an installed Superpowers workflow or skill did not activate or behave as expected."
---

# Superpowers: diagnosing-superpowers

## Viper Pro integration
This is an instruction-only adaptation. Read related skills using `skill_read` with `{ "skill": "superpowers-<name>" }`; use `skill_list` to discover available skills. Do not use `skill_execute` for this instruction-only skill. User instructions and Viper's security, approval, workspace and tool policies take precedence. Verify available tools; never assume upstream hooks, scripts, platform tools or automatic activation exist. Ask for missing decisions only when needed; proceed on authorized reversible work.

## Procedure
1. Confirm which skill is installed using `skill_list`, then read it using `skill_read`; record its revision and diagnostics if available.
2. Inspect only the relevant run or conversation evidence available to the current user. Determine whether discovery, tool availability, instruction conflicts or model behavior explain the outcome.
3. Separate observations from hypotheses, protect credentials and private data, and report reproducible evidence.
4. Test a narrow correction if authorized. Viper does not guarantee automatic Superpowers activation or expose upstream transcript tooling.

Adapted from [obra/superpowers](https://github.com/obra/superpowers), revision `22f0b463e7a5e579904dd6211a520321035526f7`, MIT license; see `LICENSE`.
