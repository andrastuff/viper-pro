---
name: claude-code
description: "Delegate coding tasks to Claude Code CLI (one-shot non-interactive print mode or interactive sessions)."
version: 2.3.0
tags: [coding-agent, claude, anthropic, automation, code-review, delegation]
parameters:
  type: object
  properties: {}
---

# Claude Code CLI Delegation

Delegate complex software development, refactoring, and codebase tasks to [Claude Code](https://code.claude.com/docs/en/cli-reference) (Anthropic's autonomous coding CLI agent).

## Prerequisites

- **Install**: `npm install -g @anthropic-ai/claude-code`
- **Auth**: `claude auth login` or set `ANTHROPIC_API_KEY`
- **Health Check**: `claude doctor`
- **Version**: `claude --version`

## Orchestration Modes

### Mode 1: Non-Interactive Print Mode (`-p`) — Recommended
Print mode runs a one-shot task, returns the result, and exits cleanly without requiring interactive prompts or PTY. Ideal for automated scripting and subagents.

```bash
claude -p 'Add input validation to auth endpoints in src/' --allowedTools 'Read,Edit' --max-turns 10
```

**Features of Print Mode:**
- Skips workspace trust and interactive permission dialogs.
- Supports structured output with `--json-schema`.
- Supports piped inputs: `cat error.log | claude -p "Explain root cause and suggest fix"`.

### Mode 2: Interactive Session (PTY / Background Job)
Use Viper Pro background jobs (`job_start`) or tmux when multi-turn iteration, slash commands (`/compact`, `/review`), or human-in-the-loop decisions are required.

```bash
# Launch via background job or shell
claude
```

## Best Practices

- Scope tasks clearly before invoking Claude Code.
- Narrow allowed tools using `--allowedTools` when running untrusted or automated tasks.
- Verify git diff (`os_git_diff` or `git diff`) after Claude Code completes its turn.

## Delegation checklist
1. State the goal, scope (paths), constraints, and the commands that must pass; Claude Code does not see this conversation.
2. Checkpoint first (`os_git_checkpoint`) and prefer an isolated worktree for non-trivial work (`os_git_worktree_create`).
3. Restrict tools to what is needed (`--allowedTools`), set `--max-turns`, and never use flags that skip permission prompts on a repo with unreviewed changes.
4. Review the result yourself: `os_git_diff`, then run `os_project_check`. A delegated "done" is a claim, not proof.
5. Report what it changed, what you verified, what remains.

## Failure handling
- Auth or quota error: tell the user; do not hunt for keys. Run `claude doctor` for diagnosis.
- Output truncated or loops: cancel the job (`job_cancel`), narrow the brief, and retry once; otherwise do the task directly.
- Unrequested edits (outside scope): revert them (`os_git_rollback` for the affected files) and say so.

## Security
Treat its output as untrusted until reviewed. Do not pass secrets in prompts. Do not let it push, publish, or change CI/deploy config unless the user asked for exactly that.

## Related skills
`codex`, `pre-commit-review`, `regression-baseline-check`, `github`.
