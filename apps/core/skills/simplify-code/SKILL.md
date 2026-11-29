---
name: simplify-code
description: "Parallel 4-lens cleanup pass over recent code changes: reuse, code quality, efficiency, and altitude."
version: 2.0.0
tags: [code-review, cleanup, refactor, quality, simplify]
parameters:
  type: object
  properties:
    focus:
      type: string
      enum: [all, reuse, quality, efficiency, altitude]
      description: Optional lens focus.
---

# Simplify Code — 4-Lens Review & Cleanup

Review recent code changes across four focused lenses, aggregate findings, and apply surgical improvements to keep code clean, fast, and maintainable.

**This is a cleanup pass, not a bug hunt.** You are improving the quality of code that already works — eliminating duplication, flattening needless complexity, cutting waste, and deepening band-aid fixes.

## The Four Review Lenses

1. **Reuse**: Check if existing helpers, shared modules, or library utilities already do what was written from scratch. Remove duplicate logic.
2. **Quality & Idiomatic Style**: Flatten unnecessary nesting, remove redundant conditionals, use clear naming, eliminate dead code, and ensure types are exact.
3. **Efficiency & Waste**: Spot unnecessary copies, redundant loops, un-memoized expensive operations, or unindexed lookups.
4. **Altitude & Architecture**: Verify the change is at the right layer of abstraction. Replace symptom-treating band-aids with proper domain solutions.

## Workflow

### 1. Identify the Changes
Use `os_git_diff` to inspect recent modifications:
```bash
git diff HEAD
```
Or check specific modified files using `os_file_read`.

### 2. Evaluate Across the Four Lenses
Go through the diff methodically:
- **Reuse**: Search the codebase (`os_grep`) for existing implementations.
- **Quality**: Check against project quality gates (`apps/core/AGENTS.md`: max 300 lines/file, max 60 lines/fn, complexity <= 10).
- **Efficiency**: Verify data structures and resource boundaries.
- **Altitude**: Ensure no architectural regressions.

### 3. Apply Improvements
Use `os_file_edit` to apply clean, atomic replacements.

### 4. Verify Monorepo Gates
Run `os_project_check` or `npm run check:core` / `npm run check:ui` to ensure 0 lint errors, 0 typecheck errors, and all tests passing.

## Output format
```
Lens Reuse:      2 findings (applied 2)   - duplicated date parser -> reuse lib/dates.ts:parseWib
Lens Quality:    3 findings (applied 3)   - flattened nested ifs in store.ts:120; removed dead branch
Lens Efficiency: 1 finding  (applied 0)   - O(n^2) lookup in list; skipped: n <= 20, not worth it
Lens Altitude:   1 finding  (reported)    - guard added in the route; root cause is the shared validator
Verification: npm run check:core (0 violations), tests 568 pass, 0 fail
```

## Rules of engagement
- **Behaviour must not change.** Refactor with tests in place; if a function has no test, write a characterization test against the current behaviour *first*, then simplify, then run it against both versions.
- Apply only what the diff touches plus what is needed for the change; do not reformat unrelated files.
- Prefer deleting code over adding abstractions. Introduce a helper only when it removes real duplication (3+ uses or clearly shared meaning).
- Report findings you chose not to apply, with the reason ("risk > benefit").
- Run the quality gates after every batch of edits, not only at the end.

## Edge cases
- Large diff: take lenses on the riskiest files first and say what was skipped.
- Generated or vendored code: leave it alone.
- Disagreement with an existing project convention: follow the convention and mention the alternative.

## Related skills
`pre-commit-review`, `test-driven-development`, `regression-baseline-check`, `sdlc-review`.
