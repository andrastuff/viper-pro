---
name: codex
description: "Delegate coding tasks to OpenAI Codex CLI for features, refactoring, and PR reviews."
version: 1.0.1
tags: [coding-agent, codex, openai, refactoring, delegation]
parameters:
  type: object
  properties: {}
---

# OpenAI Codex CLI Delegation

Delegate coding tasks to OpenAI Codex CLI via Viper Pro shell or job orchestration.

## Prerequisites

- Install: `npm install -g @openai/codex`
- Auth: Configure `OPENAI_API_KEY` or complete `codex auth`
- Must run inside a Git repository (Codex requires a git worktree)

## Execution Modes

### One-Shot Tasks
Execute single-turn commands directly:
```bash
codex exec 'Refactor payment error handling to custom error classes'
```

### Background Execution
For longer multi-file migrations or feature implementations, run through Viper Pro jobs:
```bash
codex exec --sandbox workspace-write 'Implement rate limiting middleware'
```
