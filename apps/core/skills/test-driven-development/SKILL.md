---
name: test-driven-development
description: "Test-Driven Development (TDD): enforce RED-GREEN-REFACTOR cycle with failing tests before writing production code."
version: 1.1.0
tags: [testing, tdd, quality, red-green-refactor, verification]
parameters:
  type: object
  properties: {}
---

# Test-Driven Development (TDD)

## Overview

Write the test first. Watch it fail. Write minimal code to pass.

**Core principle:** If you didn't watch the test fail, you don't know if it tests the right thing.

**Violating the letter of the rules is violating the spirit of the rules.**

## When to Use

**Always:**
- New features
- Bug fixes
- Refactoring
- Behavior changes

**Exceptions (ask the user first):**
- Throwaway prototypes
- Generated boilerplates
- Static config files

## The Iron Law

```
NO PRODUCTION CODE WITHOUT A FAILING TEST FIRST
```

Write code before the test? Delete it. Start over.
Implement fresh from tests. Period.

## The Red-Green-Refactor Cycle

### 1. RED — Write Failing Test
- Write one minimal, focused test showing what should happen.
- Clear descriptive test name describing expected behavior.
- Use real code and real assertions rather than deep mock hierarchies.

### 2. Verify RED — Watch It Fail
- **MANDATORY. Never skip.**
- Run test using `os_project_check` or native runner:
  ```bash
  npm test -- path/to/test.test.ts
  ```
- Confirm the test fails with the expected failure message, not an import or compilation syntax error.

### 3. GREEN — Minimal Implementation
- Write ONLY the minimum production code required to make the failing test pass.
- Resist the temptation to add extra features or speculative abstractions.
- Run tests: confirm GREEN.

### 4. REFACTOR — Clean Up Under Green Bar
- Improve code readability, eliminate duplication, flatten nesting.
- Keep tests green at all times during refactoring.
- Check against monorepo limits (e.g. `apps/core/AGENTS.md`: files <= 300 lines, functions <= 60 lines, complexity <= 10).
