---
name: postgres-doctor
description: Comprehensive PostgreSQL health check, database sizes, active connection monitoring, table bloat analysis, and dead tuple inspection.
version: 1.0.0
author: Viper Pro Engineering Team
tags:
  - database
  - postgresql
  - performance
  - healthcheck
parameters:
  type: object
  properties:
    database:
      type: string
      description: Target database name to inspect (defaults to viper_pro).
    limit:
      type: integer
      minimum: 1
      maximum: 50
      description: Maximum number of tables to inspect for bloat and dead tuples (defaults to 15).
  required: []
---

# PostgreSQL Health & Diagnostics SOP

Use this skill whenever the user asks to inspect, audit, or check PostgreSQL health, database performance, or storage usage.

## Operational Workflow

1. **Execute Diagnostics**:
   Use `skill_list` then `skill_read` to get the current revision and schema. Call `skill_execute` with `skill: "postgres-doctor"` and that exact `revision`, then request approval.
   Pass `{ database: "viper_pro", limit: 15 }` or specific target database if requested.

2. **Metrics Evaluated**:
   - **Database Inventory**: Total databases and disk footprint.
   - **Connection Pool**: Total connections, active queries, idle in transaction connections.
   - **Table Storage & Dead Tuples**: Largest tables and dead tuple accumulation (candidates for `VACUUM ANALYZE`).
   - **Cache Hit Ratio**: Cache efficiency percentage (healthy target > 99%).

3. **Interpreting Results**:
   - Dead tuples and cache hit ratio are evidence for investigation, not sufficient to diagnose bloat or change memory settings.
   - Reports are bounded snapshots; explicitly mention the database/table limits before drawing conclusions.
   - The script runs a read-only transaction and never repairs data. Any proposed maintenance requires a separate review and approval.

## Operator setup

Set `VIPER_SKILL_ENV_ALLOWLIST=VIPER_DB_HOST,VIPER_DB_PORT,VIPER_DB_NAME,VIPER_DB_USER,VIPER_DB_PASSWORD` only when this approved skill should access the configured database. Credentials are never inferred from sibling repos. Prefer an account with read-only diagnostic permissions. Native skills are not OS-isolated.
