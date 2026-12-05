---
name: superpowers-dispatching-parallel-agents
description: "Coordinate independent parallel investigations or isolated work with Viper subagents."
---

# Superpowers: dispatching-parallel-agents

## Viper Pro integration
This is an instruction-only adaptation. Read related skills using `skill_read` with `{ "skill": "superpowers-<name>" }`; use `skill_list` to discover available skills. Do not use `skill_execute` for this instruction-only skill. User instructions and Viper's security, approval, workspace and tool policies take precedence. Verify available tools; never assume upstream hooks, scripts, platform tools or automatic activation exist. Ask for missing decisions only when needed; proceed on authorized reversible work.

## Procedure
1. Split only genuinely independent tasks with distinct outputs and file ownership; keep dependent work sequential.
2. Check available agent tools and configured limits. Provide each agent a self-contained brief and request concrete evidence.
3. Use `agent_spawn` and `agent_wait` in separate turns; follow workspace and worktree rules for edits.
4. Reconcile findings and verify integration. If delegation is unavailable or disproportionate, complete the work locally.

Adapted from [obra/superpowers](https://github.com/obra/superpowers), revision `22f0b463e7a5e579904dd6211a520321035526f7`, MIT license; see `LICENSE`.
