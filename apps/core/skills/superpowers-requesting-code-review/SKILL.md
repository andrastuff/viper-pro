---
name: superpowers-requesting-code-review
description: "Review a meaningful code change against requirements, correctness, security and tests."
---

# Superpowers: requesting-code-review

## Viper Pro integration
This is an instruction-only adaptation. Read related skills using `skill_read` with `{ "skill": "superpowers-<name>" }`; use `skill_list` to discover available skills. Do not use `skill_execute` for this instruction-only skill. User instructions and Viper's security, approval, workspace and tool policies take precedence. Verify available tools; never assume upstream hooks, scripts, platform tools or automatic activation exist. Ask for missing decisions only when needed; proceed on authorized reversible work.

## Procedure
1. Gather the requested behavior, relevant diff, baseline and verification results without including secrets.
2. If an independent reviewer is appropriate and available, use Viper agent tools with a precise scope; otherwise review directly.
3. Prioritize actionable defects with file and line evidence, assess missing tests and distinguish confirmed issues from uncertainty.
4. Address critical issues within authorized scope and recheck affected behavior.

Adapted from [obra/superpowers](https://github.com/obra/superpowers), revision `22f0b463e7a5e579904dd6211a520321035526f7`, MIT license; see `LICENSE`.
