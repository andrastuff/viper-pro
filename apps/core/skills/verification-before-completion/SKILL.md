---
name: verification-before-completion
description: "Verify claims with fresh evidence before reporting completion: run the check, read the output, state what passed, what failed and what was never tested."
version: 1.0.0
tags: ["verification", "evidence", "discipline", "reporting"]
---

# verification-before-completion SOP

# Verification Before Completion

**Core principle:** Evidence before claims, always.

## Viper Pro integration

Instruction-only skill. Do not use `skill_execute`. User instructions, and Viper's security, approval, workspace and tool policies take precedence over this skill. Adapted from [obra/superpowers](https://github.com/obra/superpowers) `verification-before-completion` (MIT), extended with Viper-specific failure modes.

## The Iron Law

```
NO COMPLETION CLAIMS WITHOUT FRESH VERIFICATION EVIDENCE
```

If the check was not run in this task, after the final change, it is not evidence. A previous run, a plan, a scheduled job, or a memory of an earlier pass is not evidence.

## The Gate Function

Before any status claim or expression of satisfaction:

1. **IDENTIFY** — what command or observation directly proves this exact claim?
2. **RUN** — execute it fully, now, after the last change.
3. **READ** — read the entire output; note exit code, counts, skips, warnings.
4. **JUDGE** — does the output actually confirm the claim?
   - Yes → claim it, and quote the evidence.
   - No → state the real status and the evidence.
   - Cannot run → say the check was not performed. Never substitute confidence.
5. **ONLY THEN** — speak.

Skipping any step is not verification; it is assertion.

## Viper-specific failure mode: the verification tool itself is broken

Measured on 2026-12-05 from `viper_usage`: `os_project_check` fails 22.3% (23/103), `os_git_worktree_verify` fails 86% (6/7), `os_shell_exec` fails 18.8% (181/962).

**Rule:** when a verification tool errors out, the result is *UNVERIFIED* — never *passed*. Report three things:

1. which tool failed,
2. the error text,
3. what a human should do to check it manually.

Never lower the bar because the tool is flaky, and never re-run an identical failing call expecting a different result. Change the input, change the tool, or report the blocker.

A red check is information. A silenced red check is a lie.

## Not sufficient on its own

| Claim | Requires | NOT sufficient |
|---|---|---|
| Tests pass | Test command output, 0 failures | Earlier run, "should pass" |
| Types/lint clean | That tool's output, 0 errors | The other tool passing |
| Build works | Build command exit 0 | Lint passing, logs look fine |
| Bug fixed | Original symptom retested | Code changed, "makes sense" |
| Regression test works | Red→green cycle actually observed | Test passes once |
| File/artifact produced | Re-open it, check size/dimensions/content | The write call returned ok |
| Image/chart correct | Actually LOOK at it | Render exit code 0 |
| Subagent finished | Read the diff/files yourself | Subagent says "success" |
| Requirement met | Line-by-line checklist against the request | Adjacent tests passing |

## Physical artifacts need physical inspection

A render succeeding only proves the file exists. Exit code 0 from matplotlib proves nothing about label collisions, clipped axes, or unreadable text.

For images, charts, PDFs, audio and video: **open the artifact and inspect it**. State what you saw. If you cannot inspect it, say the artifact is unverified — do not describe it from the generating code.

## Red flags — STOP

- "seharusnya", "mestinya", "probably", "should", "looks correct", "seems fine"
- Expressing satisfaction before running the check
- Reporting "done" while any check from this task is still red or unrun
- Treating a tool error as a pass
- Trusting your own earlier claim from this same task without re-reading its evidence
- Publishing or committing before the verify step
- Repeating an identical failing call instead of diagnosing it

## Rationalization prevention

| Excuse | Reality |
|---|---|
| "I'm confident it works" | Confidence is not evidence |
| "It worked a minute ago" | The last change invalidates it |
| "The check is flaky anyway" | Report it as unverified; do not claim pass |
| "Only a small change" | Small changes break things silently |
| "Agent/tool said success" | Verify the artifact yourself |
| "Partial check is enough" | Partial proves only the part checked |
| "No time to re-run" | An unverified claim costs more than the re-run |
| "Different wording so the rule doesn't apply" | Spirit over letter |

## Reporting format

State plainly: what was verified (with the raw numbers/output), what failed, and what was never tested. A short honest report beats a complete-looking false one.

```
VERIFIED   <claim> — <command> → <observed result>
FAILED     <claim> — <error text>
UNTESTED   <claim> — not checked because <reason>
```
