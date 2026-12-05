---
name: systematic-debugging
description: "4-phase root cause debugging: investigate, isolate, reproduce with tight loops, and verify before fixing."
version: 1.1.0
tags: [debugging, troubleshooting, problem-solving, root-cause, investigation]
parameters:
  type: object
  properties: {}
---

# Systematic Debugging

## Overview

Random fixes waste time and create new bugs. Quick patches mask underlying issues.

**Core principle:** ALWAYS find root cause before attempting fixes. Symptom fixes are failure.

**Violating the letter of this process is violating the spirit of debugging.**

## The Iron Law

```
NO FIXES WITHOUT ROOT CAUSE INVESTIGATION FIRST
```

If you haven't completed Phase 1, you cannot propose fixes.

## The Feedback Loop Rule

The feedback loop is the debugging work. Before reading code to build a theory, create or identify a **tight** command that can go red on the user's exact symptom and green when the bug is fixed. A tight loop is fast, deterministic, agent-runnable, and specific enough to catch this bug — not merely "doesn't crash".

When a clean repro is hard, spend disproportionate effort building the loop. Guessing without a red-capable loop is the failure mode this skill exists to prevent.

## When to Use

Use for ANY technical issue:
- Test failures
- Bugs in production
- Unexpected behavior
- Performance problems
- Build failures
- Integration issues

**Use this ESPECIALLY when:**
- Under time pressure (emergencies make guessing tempting)
- "Just one quick fix" seems obvious
- You've already tried multiple fixes
- Previous fix didn't work
- You don't fully understand the issue

## The Four Phases

You MUST complete each phase before proceeding to the next.

---

## Phase 1: Root Cause Investigation

**BEFORE attempting ANY fix:**

### 1. Read Error Messages Carefully
- Don't skip past errors or warnings
- They often contain the exact solution
- Read stack traces completely
- Note line numbers, file paths, error codes

**Action:** Use `os_file_read` on the relevant source files. Use `os_grep` to find error strings in the workspace.

### 2. Build a Tight Feedback Loop
- Can you trigger the user's exact symptom with one command?
- Does the command fail for this bug and only pass once the bug is fixed?
- Is it fast enough to run repeatedly?
- Is it deterministic?

**Ways to construct a loop:**
1. Failing test at the seam: unit, integration, or end-to-end (`os_project_check`).
2. Scripted reproduction command in `sandbox_exec`.
3. Minimal throwaway harness that runs the failing path.

### 3. Check Recent Changes
- What changed recently that could cause this?
- Use `os_git_status` and `os_git_diff` to inspect recent modifications.

### 4. Gather Evidence in Multi-Component Systems
For each component boundary:
- Log what data enters the component
- Log what data exits the component
- Verify state and configuration at each layer

### 5. Trace Data Flow
- Where does the bad value originate?
- What called this function with the bad value?
- Keep tracing upstream until you find the source
- Fix at the source, not at the symptom

---

## Phase 2: Pattern Analysis

### 0. Minimize the Reproduction
Shrink the repro to the smallest scenario that still goes red. Cut inputs, config, and data one at a time.

### 1. Find Working Examples
- Locate similar working code in the same codebase using `os_grep`.
- Compare against working references.

### 2. Identify Differences
- List every difference between working and broken patterns.
- Don't assume minor differences cannot matter.

---

## Phase 3: Hypothesis and Testing

### 1. Form Ranked Falsifiable Hypotheses
- Generate 3–5 plausible hypotheses before testing any single one.
- Rank them by likelihood and cheapness to falsify.
- State testable predictions: "If X is the cause, then changing Y should result in Z."

### 2. Test Minimally
- Test the highest-ranked hypothesis with the smallest possible probe.
- Change one variable at a time.
- Verify before continuing.

---

## Phase 4: Implementation

### 1. Create Failing Test Case
- Simplest possible reproduction test (`os_project_check`).
- Confirm RED before editing production code.

### 2. Implement Single Fix
- Address root cause using `os_file_edit`.
- Keep changes isolated.

### 3. Verify Fix
- Run test loop: verify GREEN.
- Verify full test suite passes without regression.

### 4. If Fix Doesn't Work — Rule of Three
- If < 3 fixes tried: Return to Phase 1.
- If >= 3 fixes tried: STOP. Question the architecture, coupling, and fundamental assumptions before attempting Fix #4.


## Rules
- Sebelum menyatakan perbaikan selesai: (1) reproduksi gejala asli dan tunjukkan sudah hilang, bukan hanya "kode berubah"; (2) bila perbaikan gagal 3x beruntun, hentikan dan pertanyakan arsitektur, jangan coba fix ke-4; (3) bila ALAT verifikasi itu sendiri error (os_project_check, os_git_worktree_verify, os_shell_exec), hasilnya UNVERIFIED — bukan lulus; sebutkan alat mana yang gagal, teks error-nya, dan cara memeriksa manual. Jangan menurunkan standar karena alatnya flaky.
- Ringkasan eksekusi Viper Pro: (1) Baca error & trace penuh dulu (`os_file_read`, `os_grep`); (2) Jangan edit sebelum akar masalah terbukti; (3) Verifikasi tiap hipotesis dengan `os_project_check`; (4) Jika 3 perbaikan gagal beruntun, hentikan dan evaluasi ulang arsitektur.

## Pitfalls
- Tiga teknik upstream (root-cause-tracing, defense-in-depth, condition-based-waiting) semula TIDAK ikut saat skill ini diadaptasi ke Viper, sehingga agen hanya punya 4 fase tanpa alat untuk menelusuri pemicu asli maupun mengganti sleep arbitrer. Kekosongan ini terbukti berbiaya: bug skill media-downloader diperbaiki di gejala (memasang yt-dlp) sebelum akar (skill ditulis untuk macOS) ditemukan. Selain itu, alat verifikasi di mesin ini sendiri tidak selalu bisa diandalkan — os_project_check gagal 22,3% (23/103) dan os_git_worktree_verify gagal 86% (6/7) per 2026-12-05 — jadi kegagalan alat TIDAK BOLEH diperlakukan sebagai lulus; laporkan sebagai UNVERIFIED.