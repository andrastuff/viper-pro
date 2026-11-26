---
name: claude-code
description: "Delegate coding tasks to Claude Code CLI (one-shot non-interactive print mode or interactive sessions)."
version: 2.2.1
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
