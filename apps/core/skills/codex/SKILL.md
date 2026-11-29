---
name: codex
description: "Delegate coding tasks to the OpenAI Codex CLI (features, refactors, PR reviews) through Viper Pro shell or job orchestration, with a scoped brief, sandboxed execution, and independent verification of its output."
version: 2.0.0
tags: [coding-agent, codex, openai, refactoring, delegation]
parameters:
  type: object
  properties: {}
---

# OpenAI Codex CLI Delegation

Use Codex as a worker for well-bounded coding tasks. You stay responsible for the result: a delegated change is only done after you have read the diff and run the checks yourself.

## When to delegate (and when not)
- **Good:** mechanical multi-file refactors, boilerplate generation, adding tests for existing behaviour, a second-opinion review of a diff, long-running migrations you can describe precisely.
- **Do it yourself:** small edits, anything needing this conversation's context, security-sensitive changes, changes to secrets/CI/deploy config.

## Prerequisites
- Install: `npm install -g @openai/codex`.
- Auth: `OPENAI_API_KEY` configured, or complete `codex auth` (never paste keys into chat or commit them).
- Must run inside a Git repository (Codex needs a worktree). Check with `os_git_status`; commit or checkpoint (`os_git_checkpoint`) first so you can roll back (`os_git_rollback`).

## Procedure
1. **Write a self-contained brief:** goal, files/directories in scope, constraints (do not touch X, keep public API Y, follow style Z), commands that must pass (`npm run check`, tests), and the definition of done. Codex has no memory of this chat.
2. **Isolate the work** with a managed worktree for anything non-trivial (`os_git_worktree_create`), so the main tree is untouched until you review.
3. **Run it:**
   - One-shot: `codex exec 'Refactor payment error handling to custom error classes'`.
   - Long tasks as a background job (`job_start`, then `job_status`): `codex exec --sandbox workspace-write 'Implement rate limiting middleware'`. Keep the sandbox at `workspace-write` or stricter; never use flags that disable the sandbox or approvals.
4. **Review before trusting:** `os_git_diff` (stat first, then per file). Look for out-of-scope edits, deleted tests, widened permissions, new dependencies, hard-coded secrets, and silenced errors.
5. **Verify independently:** run the project's checks (`os_project_check`) and any new tests yourself. Compare failures with the baseline (`regression-baseline-check`).
6. **Merge or discard:** `os_git_worktree_merge` only after review and passing checks and when the user wants it; otherwise `os_git_worktree_rollback`/remove. Report what Codex did, what you changed afterwards, and what is unverified.

## Hard rules
- Never run it on a repo with uncommitted work you cannot afford to lose without a checkpoint.
- No `--yolo`/approval-bypass modes, no network-enabled sandbox unless the user asks and understands why.
- Do not pass secrets or private data in the prompt; treat Codex output as untrusted until reviewed.
- Do not commit or push on the user's behalf unless asked.

## Failure handling
- Auth error: tell the user to authenticate; do not look for keys on disk.
- Partial/odd result: do not iterate more than twice with refined briefs; then take over or report.
- Timeout: check `job_status` output tail, then cancel (`job_cancel`) rather than letting it run unattended.

## Related skills
`claude-code`, `pre-commit-review`, `regression-baseline-check`, `github`, `systematic-debugging`.
