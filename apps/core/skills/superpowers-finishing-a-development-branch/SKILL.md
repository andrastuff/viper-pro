---
name: superpowers-finishing-a-development-branch
description: "Verify and review a completed branch and identify the next authorized integration step."
---

# Superpowers: finishing-a-development-branch

## Viper Pro integration
This is an instruction-only adaptation. Read related skills using `skill_read` with `{ "skill": "superpowers-<name>" }`; use `skill_list` to discover available skills. Do not use `skill_execute` for this instruction-only skill. User instructions and Viper's security, approval, workspace and tool policies take precedence. Verify available tools; never assume upstream hooks, scripts, platform tools or automatic activation exist. Ask for missing decisions only when needed; proceed on authorized reversible work.

## Procedure
1. Verify the final diff and run checks appropriate to the change; report failures and skipped checks.
2. Check for uncommitted changes and confirm ownership before any cleanup.
3. Follow the user's requested integration path. Obtain required approval for merge, push, publication or destructive cleanup. Never assume a branch was merged or deployed.

Adapted from [obra/superpowers](https://github.com/obra/superpowers), revision `22f0b463e7a5e579904dd6211a520321035526f7`, MIT license; see `LICENSE`.
