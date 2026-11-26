---
name: document-to-action-items
description: "Extract cited obligations, deadlines, and actionable tasks from contracts, reports, and documents."
version: 0.1.0
tags: [documents, action-items, deadlines, contracts, extraction]
parameters:
  type: object
  properties: {}
---

# Document to Action Items

Extract verifiable facts, deadlines, obligations, and actionable tasks from contracts, technical specifications, and documents.

## Procedure

1. **Inventory Document**:
   - Identify version, dates, parties, and scope.
   - Separate authoritative agreements from draft proposals.

2. **Extract with Provenance**:
   - Every extracted action item MUST cite its exact section or paragraph in the source document.
   - Preserve modal verbs accurately: distinguish "must / shall" (hard obligations) from "may / should" (discretionary).

3. **Classification**:
   - **Deadlines & Milestones**: Exact dates, dependencies, and delivery gates.
   - **Financial Obligations**: Invoicing triggers, penalties, caps.
   - **Operational Tasks**: Who does what, explicit owner, and acceptance criteria.
   - **Ambiguities & Risks**: Highlight open conditions or undefined terms.

4. **Structured Action List**:
   - Output structured markdown checklist with Task, Owner, Due Date, and Citation Source.
