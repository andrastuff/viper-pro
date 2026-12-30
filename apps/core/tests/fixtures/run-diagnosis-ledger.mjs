const digest = "a".repeat(64);
const base = 1000;

async function seedModel(db, id, owner, rows) {
  for (const [index, call] of rows.entries()) {
    const stepId = `${id}-step-${index}`;
    await db.query(`INSERT INTO viper_engine.run_steps (id,run_id,step_index,actor_id,app_id,tenant_key,started_at_ms)
      VALUES ($1,$2,$3,$4,$5,$6,$7)`, [stepId, id, index + 1, ...owner, base + call.startMs]);
    await db.query(`INSERT INTO viper_engine.model_calls (id,run_id,step_id,actor_id,app_id,tenant_key,attempt,provider,model,
      usage_source,outcome,input_tokens,cache_read_tokens,started_at_ms,ended_at_ms,failure_code)
      VALUES ($1,$2,$3,$4,$5,$6,1,'fixture','fixture',$7,$8,$9,$10,$11,$12,$13)`,
    [`${id}-model-${index}`, id, stepId, ...owner, call.inputTokens == null ? "unavailable" : "provider",
      call.outcome, call.inputTokens ?? null, call.cacheReadTokens ?? null, base + call.startMs,
      call.endMs == null ? null : base + call.endMs, call.outcome === "failed" ? "timeout" : null]);
  }
}

async function seedTool(db, id, owner, attempts, approvals) {
  const server = `${id}-server`, connection = `${id}-connection`;
  await db.query(`INSERT INTO viper_engine.mcp_servers (id,app_id,tenant_key,transport,endpoint_ref,created_at_ms,updated_at_ms)
    VALUES ($1,$2,$3,'stdio','fixture',1,1)`, [server, owner[1], owner[2]]);
  await db.query(`INSERT INTO viper_engine.mcp_connections (id,server_id,actor_id,app_id,tenant_key,auth_state,created_at_ms,updated_at_ms)
    VALUES ($1,$2,$3,$4,$5,'ready',1,1)`, [connection, server, ...owner]);
  const bind = (key, status, count, tool = 'fixture') => db.query(`INSERT INTO viper_engine.tool_calls (run_id,id,actor_id,app_id,tenant_key,
    step_id,status,attempts,connection_id,server_id,tool_name,definition_version,arguments_digest,requires_approval,created_at_ms,updated_at_ms)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$13,'1',$11,$12,1,1)`, [id, key, ...owner, `${id}-step-0`, status, count,
    connection, server, digest, count === 0 ? 1 : 0, tool]);

  for (const [index, attempt] of attempts.entries()) {
    const key = `${id}-tool-${index}`;
    await bind(key, attempt.endMs == null ? "dispatching" : attempt.status, 1, attempt.tool);
    await db.query(`INSERT INTO viper_engine.tool_call_attempts (run_id,tool_call_id,attempt,actor_id,app_id,tenant_key,
      dispatched_at_ms,settled_at_ms,result_kind) VALUES ($1,$2,1,$3,$4,$5,$6,$7,$8)`,
    [id, key, ...owner, base + attempt.startMs, attempt.endMs == null ? null : base + attempt.endMs,
      attempt.endMs == null ? null : attempt.status]);
  }
  for (const [index, approval] of approvals.entries()) {
    const key = `${id}-approval-${index}`;
    const decided = approval.decidedMs == null ? null : base + approval.decidedMs;
    await bind(key, "awaiting_approval", 0);
    await db.query(`INSERT INTO viper_engine.approvals (id,actor_id,app_id,tenant_key,run_id,tool_call_id,connection_id,
      server_id,tool_name,definition_version,arguments_digest,status,created_at_ms,updated_at_ms,expires_at_ms,
      decided_at_ms,decided_by,arguments,tool_snapshot) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'fixture','1',$9,$10,$11,$11,$12,$13,$14,'{}','{}')`,
    [key, ...owner, id, key, connection, server, digest, decided == null ? "pending" : "accepted",
      base + approval.createdMs, base + approval.createdMs + 1_000_000, decided, decided == null ? null : owner[0]]);
  }
}

/** Replays sanitized run intervals into an isolated engine ledger without dispatching tools. */
export async function seedDiagnosisRun(db, trace, owner = ["alice", "viper", "tenant"]) {
  const id = trace.trace, chat = `${id}-chat`;
  await db.query(`INSERT INTO viper_engine.conversations (id,actor_id,app_id,tenant_key,created_at_ms,updated_at_ms)
    VALUES ($1,$2,$3,$4,$5,$5)`, [chat, ...owner, base]);
  await db.query(`INSERT INTO viper_engine.runs (id,actor_id,app_id,tenant_key,conversation_id,status,created_at_ms,updated_at_ms)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [id, ...owner, chat, trace.status, base, base + trace.wallMs]);
  await seedModel(db, id, owner, trace.model);
  await seedTool(db, id, owner, trace.attempts, trace.approvals);
  return { id, chat };
}
