---
name: sdlc-review
description: "Review implementation handoffs, verify acceptance criteria, and route quality verdicts."
version: 1.1.0
tags: [kanban, review, quality, verification, sdlc]
parameters:
  type: object
  properties: {}
---

# SDLC Review & Quality Gate

Independently verify deliverables handed off from implementation runs before approval, requesting changes, or escalating. This skill audits deliverables and evidence objectively without taking over implementer tasks.

## Review Protocol

1. **Orient from Task Specification**:
   - Read the original task requirements and explicit acceptance criteria.
   - Inspect the implementation summary, modified files, and test coverage evidence.
   - Treat the implementer's narrative as a claim to verify, not proof of correctness.

2. **Decorrelated Review Lenses**:
   - **Lens 1 (Artifact Cold Read)**: Read the diff independently before reading the implementer's narrative to spot design defects and assumptions.
   - **Lens 2 (Execution)**: Run verification directly via `os_project_check` or test runners. Empirically verify reported behavior.
   - **Lens 3 (Contract & Boundaries)**: Audit edge cases, security boundaries, error propagation, and performance impact.

3. **Verdicts**:
   - **Approve**: Acceptance criteria pass with verified regression tests and 0 quality violations.
   - **Request Changes**: Concrete implementation defects or missing test coverage identified.
   - **Escalate / Block**: Fundamental architecture defect or missing external requirement.
