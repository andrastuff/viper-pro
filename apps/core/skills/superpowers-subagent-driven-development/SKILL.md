---
name: superpowers-subagent-driven-development
description: "Delegate substantial independent implementation or review tasks to Viper subagents when available."
---

# Superpowers: subagent-driven-development

## Viper Pro integration
This is an instruction-only adaptation. Read related skills using `skill_read` with `{ "skill": "superpowers-<name>" }`; use `skill_list` to discover available skills. Do not use `skill_execute` for this instruction-only skill. User instructions and Viper's security, approval, workspace and tool policies take precedence. Verify available tools; never assume upstream hooks, scripts, platform tools or automatic activation exist. Ask for missing decisions only when needed; proceed on authorized reversible work.

## Procedure
1. Confirm subagents are available and delegation is appropriate for the task and policy; otherwise use `superpowers-executing-plans`.
2. Give each agent a bounded task, required context, constraints, owned files and expected evidence. Avoid concurrent edits to the same files.
3. Use Viper `agent_spawn` and `agent_wait` according to their schemas, each in a separate turn. Respect configured permissions, approval and model settings.
4. Inspect and integrate results, resolve issues, and verify the overall change. Do not assume upstream dispatch tools or review scripts exist.

Adapted from [obra/superpowers](https://github.com/obra/superpowers), revision `22f0b463e7a5e579904dd6211a520321035526f7`, MIT license; see `LICENSE`.
