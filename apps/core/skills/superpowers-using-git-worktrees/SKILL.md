---
name: superpowers-using-git-worktrees
description: "Use isolated Git worktrees for substantial or parallel repository changes when appropriate."
---

# Superpowers: using-git-worktrees

## Viper Pro integration
This is an instruction-only adaptation. Read related skills using `skill_read` with `{ "skill": "superpowers-<name>" }`; use `skill_list` to discover available skills. Do not use `skill_execute` for this instruction-only skill. User instructions and Viper's security, approval, workspace and tool policies take precedence. Verify available tools; never assume upstream hooks, scripts, platform tools or automatic activation exist. Ask for missing decisions only when needed; proceed on authorized reversible work.

## Procedure
1. Inspect repository status, branches, existing worktrees and project instructions; preserve uncommitted user changes.
2. When isolation is useful and authorized, use Viper's `os_git_worktree_create` and inspect its result; choose an allowed location.
3. Perform work in the worktree, verify results and inspect the diff. Follow project coordination rules.
4. Do not merge, delete a worktree, overwrite changes or publish unless authorized and appropriate. Use available Viper worktree tools and their approval policy.

Adapted from [obra/superpowers](https://github.com/obra/superpowers), revision `22f0b463e7a5e579904dd6211a520321035526f7`, MIT license; see `LICENSE`.
