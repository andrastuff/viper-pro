import { isSqlite } from "../runtime/database.js";
import { runSpans, traceRequest } from "./otlp-spans.js";
import type { ModelCallRow, RunRow, ToolAttemptRow } from "./otlp-spans.js";

type Env = Readonly<Record<string, string | undefined>>;
type Row = Record<string, unknown>;
interface Queryable { query(sql: string, values?: readonly unknown[]): Promise<{ rows: readonly unknown[] }>; readonly dialect?: string }

export interface TelemetryConfig {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly serviceName: string;
}

const POLL_MS = 15_000, SETTLE_MS = 5_000, SEND_TIMEOUT_MS = 10_000, RUNS_PER_BATCH = 20;

/** Standard OpenTelemetry variables; without OTEL_EXPORTER_OTLP_ENDPOINT nothing is exported. */
export function parseTelemetryConfig(env: Env): TelemetryConfig | undefined {
  const endpoint = env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
  if (!endpoint) return undefined;
  if (!/^https?:\/\//.test(endpoint) || !URL.canParse(endpoint)) throw new Error("Invalid OTEL_EXPORTER_OTLP_ENDPOINT");
  const headers: Record<string, string> = {};
  for (const pair of (env.OTEL_EXPORTER_OTLP_HEADERS ?? "").split(",").map(part => part.trim()).filter(Boolean)) {
    const split = pair.indexOf("=");
    if (split < 1) throw new Error("Invalid OTEL_EXPORTER_OTLP_HEADERS");
    headers[pair.slice(0, split).trim()] = decodeURIComponent(pair.slice(split + 1).trim());
  }
  return { url: `${endpoint.replace(/\/+$/, "")}/v1/traces`, headers, serviceName: env.OTEL_SERVICE_NAME?.trim() || "viper-pro" };
}

const text = (value: unknown) => value === null || value === undefined ? undefined : String(value);
const count = (value: unknown) => value === null || value === undefined ? undefined : Number(value);

/** Starts the exporter when an OTLP endpoint is configured. */
export function startTelemetry(db: Queryable, env: Env): TelemetryExporter | undefined {
  const config = parseTelemetryConfig(env);
  if (!config) return undefined;
  const exporter = new TelemetryExporter(db, config);
  exporter.start();
  return exporter;
}

/**
 * Sends finished runs from the engine ledger to an OTLP collector. It only reads the ledger, outside the execution path, so a
 * slow or missing collector cannot delay a run. The cursor lives in memory: runs that finish while the core is down are not sent.
 */
export class TelemetryExporter {
  private cursor: { readonly atMs: number; readonly id: string };
  private timer: NodeJS.Timeout | undefined;
  private active: Promise<void> | undefined;
  private failing = false;
  private readonly abort = new AbortController();

  constructor(private readonly db: Queryable, private readonly config: TelemetryConfig, private readonly now: () => number = Date.now) {
    this.cursor = { atMs: now(), id: "" };
  }

  start(): void {
    this.timer = setInterval(() => { this.active ??= this.tick().finally(() => { this.active = undefined; }); }, POLL_MS);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    clearInterval(this.timer);
    this.abort.abort();
    await this.active;
  }

  /** Exports until no finished run is left; returns the number sent. The cursor moves only after the collector accepts a batch. */
  async flush(): Promise<number> {
    for (let sent = 0; ;) {
      const runs = await this.finishedRuns(), last = runs.at(-1);
      if (!last || this.abort.signal.aborted) return sent;
      const spans = [];
      for (const run of runs) spans.push(...runSpans(run, await this.modelCalls(run.id), await this.toolAttempts(run.id)));
      await this.send(JSON.stringify(traceRequest(this.config.serviceName, spans)));
      this.cursor = { atMs: last.endMs, id: last.id };
      sent += runs.length;
    }
  }

  private async tick(): Promise<void> {
    try {
      await this.flush();
      this.failing = false;
    } catch (error) {
      if (this.failing || this.abort.signal.aborted) return; // one line per outage, not one per poll
      this.failing = true;
      console.log(JSON.stringify({ event: "telemetry_export_failed", error: String(error).slice(0, 200) }));
    }
  }

  private async send(body: string): Promise<void> {
    const response = await fetch(this.config.url, { method: "POST", body, redirect: "error",
      headers: { ...this.config.headers, "content-type": "application/json" },
      signal: AbortSignal.any([this.abort.signal, AbortSignal.timeout(SEND_TIMEOUT_MS)]) });
    await response.body?.cancel();
    if (!response.ok) throw new Error(`Collector answered HTTP ${response.status}`);
  }

  /** The engine stores times as epoch ms on SQLite and as timestamptz on PostgreSQL. */
  private ms(column: string): string {
    return isSqlite(this.db as Parameters<typeof isSqlite>[0]) ? `${column}_ms` : `floor(extract(epoch FROM ${column}) * 1000)`;
  }

  private async finishedRuns(): Promise<RunRow[]> {
    const ended = this.ms("updated_at");
    const result = await this.db.query(`SELECT id, parent_run_id, root_run_id, conversation_id, status, agent_profile,
        ${this.ms("created_at")} AS start_ms, ${ended} AS end_ms
      FROM viper_engine.runs
      WHERE status IN ('completed', 'failed', 'cancelled', 'partial')
        AND (${ended} > $1 OR (${ended} = $1 AND id > $2)) AND ${ended} <= $3
      ORDER BY ${ended}, id LIMIT ${RUNS_PER_BATCH}`, [this.cursor.atMs, this.cursor.id, this.now() - SETTLE_MS]);
    return (result.rows as readonly Row[]).map(row => ({ id: String(row.id), parentRunId: text(row.parent_run_id),
      rootRunId: text(row.root_run_id), conversationId: String(row.conversation_id), status: String(row.status),
      agentProfile: text(row.agent_profile), startMs: Number(row.start_ms), endMs: Number(row.end_ms) }));
  }

  private async modelCalls(runId: string): Promise<ModelCallRow[]> {
    const result = await this.db.query(`SELECT id, provider, model, outcome, failure_code, input_tokens, output_tokens,
        cache_read_tokens, ${this.ms("started_at")} AS start_ms, ${this.ms("ended_at")} AS end_ms
      FROM viper_engine.model_calls WHERE run_id = $1 AND ${this.ms("ended_at")} IS NOT NULL ORDER BY start_ms, id`, [runId]);
    return (result.rows as readonly Row[]).map(row => ({ id: String(row.id), provider: String(row.provider), model: String(row.model),
      outcome: String(row.outcome), failureCode: text(row.failure_code), inputTokens: count(row.input_tokens),
      outputTokens: count(row.output_tokens), cacheReadTokens: count(row.cache_read_tokens),
      startMs: Number(row.start_ms), endMs: Number(row.end_ms) }));
  }

  private async toolAttempts(runId: string): Promise<ToolAttemptRow[]> {
    const result = await this.db.query(`SELECT a.tool_call_id, a.attempt, a.result_kind, c.tool_name,
        ${this.ms("a.dispatched_at")} AS start_ms, ${this.ms("a.settled_at")} AS end_ms
      FROM viper_engine.tool_call_attempts a JOIN viper_engine.tool_calls c ON c.run_id = a.run_id AND c.id = a.tool_call_id
      WHERE a.run_id = $1 AND a.result_kind IS NOT NULL ORDER BY start_ms, a.tool_call_id, a.attempt`, [runId]);
    return (result.rows as readonly Row[]).map(row => ({ toolCallId: String(row.tool_call_id), attempt: Number(row.attempt),
      toolName: String(row.tool_name), resultKind: String(row.result_kind), startMs: Number(row.start_ms), endMs: Number(row.end_ms) }));
  }
}
