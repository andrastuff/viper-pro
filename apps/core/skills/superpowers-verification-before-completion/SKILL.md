---
name: superpowers-verification-before-completion
description: "Verify fixes, implementations and claims with current evidence before reporting completion."
---

# Superpowers: verification-before-completion

## Viper Pro integration
This is an instruction-only adaptation. Read related skills using `skill_read` with `{ "skill": "superpowers-<name>" }`; use `skill_list` to discover available skills. Do not use `skill_execute` for this instruction-only skill. User instructions and Viper's security, approval, workspace and tool policies take precedence. Verify available tools; never assume upstream hooks, scripts, platform tools or automatic activation exist. Ask for missing decisions only when needed; proceed on authorized reversible work.

## Procedure
1. Identify the commands or observations that directly demonstrate the requested behavior and any meaningful edge case.
2. Run the appropriate checks after the final change; inspect exit status and results, including failures and skips.
3. Report what passed, what was not checked, and any relevant limitations. Do not infer success from an earlier run or from an action that was merely scheduled.

Adapted from [obra/superpowers](https://github.com/obra/superpowers), revision `22f0b463e7a5e579904dd6211a520321035526f7`, MIT license; see `LICENSE`.
