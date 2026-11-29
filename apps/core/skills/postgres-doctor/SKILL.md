---
name: postgres-doctor
description: Comprehensive PostgreSQL health check, database sizes, active connection monitoring, table bloat analysis, and dead tuple inspection.
version: 2.0.0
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

## How to read the results
- **Cache hit ratio** below ~95% on a busy database suggests too little memory for the working set or missing indexes; between 95% and 99% is acceptable, above 99% healthy.
- **Idle in transaction** connections that persist for minutes hold locks and block vacuum: find the application path that does not commit/rollback.
- **Dead tuples** above ~20% of live tuples on a large table, or a very old last autovacuum, call for `VACUUM (ANALYZE)` (on busy tables prefer off-peak hours) and a look at autovacuum settings.
- **Connection count** near `max_connections` points to missing pooling; recommend a pooler rather than raising the limit blindly.

## Report format
```
Database viper_pro: 412 MB | Connections 18/100 (idle in tx: 2, oldest 14 min)
Cache hit: 99.4% (healthy) | Largest tables: followups 120 MB, tool_calls 95 MB
Needs attention: tool_calls dead tuples 31% (last autovacuum 9 days ago)
Suggested actions (not run): VACUUM (ANALYZE) tool_calls; review idle-in-transaction source
```

## Safety
- Diagnostics are read-only. **Never run VACUUM FULL, REINDEX, DROP, TRUNCATE, or kill sessions without explicit approval** that names the object and the expected lock impact.
- Do not print connection strings or passwords. Redact application names and query text that may contain personal data.
- If the database is SQLite (the default local setup), say so: these Postgres diagnostics do not apply; offer integrity checks appropriate to SQLite instead.

## Edge cases
- Permission errors on system views: report which metrics could not be read and stop; do not escalate privileges.
- Very large catalogs: use the `limit` parameter and say that results are the top N.

## Related skills
`ci-cd-doctor`, `systematic-debugging`, `data-analyst-excel`.
