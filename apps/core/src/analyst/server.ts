import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TrustedScope } from "viper-engine";
import { z } from "zod";
import type { ArtifactPublisher } from "../artifacts/mcp.js";
import type { EmailAttachment } from "../channels/email/mime.js";
import { toolFailure } from "../server/tool-errors.js";
import { DetailedToolError } from "../tools/os/tool-error.js";
import type { AnalystDatabase, QueryResult } from "./database.js";
import { buildReport, readReport, REPORT_FORMATS, type ReportBlock, type ReportConfig, type ReportFile } from "./report.js";

export interface AnalystEmail { readonly to: string; readonly subject: string; readonly body: string; readonly attachments: readonly EmailAttachment[] }
export interface AnalystServices {
  readonly database?: Pick<AnalystDatabase, "query" | "schema"> | undefined;
  readonly report: ReportConfig;
  sendEmail(scope: TrustedScope, message: AnalystEmail): Promise<unknown>;
  audit(entry: Record<string, unknown>): void;
}
export interface AnalystContext { readonly scope: TrustedScope; readonly workspaceRoot: string; readonly publish?: ArtifactPublisher | undefined }

const CHAT_LIMITS = { rows: 200, bytes: 60_000, timeoutMs: 30_000 };
const REPORT_LIMITS = { rows: 50_000, bytes: 40 * 1024 * 1024, timeoutMs: 90_000 };
const PDF_ROWS = 1000;
const TYPES: Record<string, string> = { pdf: "application/pdf", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };

const text = (max: number) => z.string().trim().min(1).max(max);
const block = z.discriminatedUnion("type", [
  z.object({ type: z.literal("heading"), level: z.number().int().min(2).max(3).default(2), text: text(200) }).strict(),
  z.object({ type: z.literal("paragraph"), text: text(5000) }).strict(),
  z.object({ type: z.literal("bullets"), items: z.array(text(1000)).min(1).max(50) }).strict(),
  z.object({ type: z.literal("callout"), variant: z.enum(["info", "warn", "bad", "good"]).default("info"), text: text(2000) }).strict(),
  z.object({ type: z.literal("kpis"), items: z.array(z.object({ value: text(60), label: text(100) }).strict()).min(1).max(8) }).strict(),
  z.object({ type: z.literal("table"), caption: text(200), sheet: text(31).optional(), sql: text(20_000) }).strict(),
]);
const reportInput = z.object({ title: text(200), subtitle: text(300).optional(), formats: z.array(z.enum(REPORT_FORMATS)).min(1).max(2),
  landscape: z.boolean().default(false), blocks: z.array(block).min(1).max(60) }).strict();
const emailInput = z.object({ to: z.array(z.email().max(254)).min(1).max(10), subject: text(300), body: text(20_000), files: z.array(text(120)).max(5).default([]) }).strict();

const reply = (data: Record<string, unknown>, note?: string) => ({ structuredContent: { kind: "viper_analyst_v1", ...data },
  content: [{ type: "text" as const, text: note ?? JSON.stringify(data) }] });

/** The whole tool surface of an analyst account. Nothing else is registered, so nothing else can be called. */
export function createAnalystMcpServer(services: AnalystServices, context: AnalystContext): McpServer {
  const server = new McpServer({ name: "viper-pro-analyst", version: "0.1.0" });
  registerData(server, services, context);
  registerReport(server, services, context);
  registerEmail(server, services, context);
  return server;
}

/** Every call is logged with its SQL or recipients, never with result rows. */
async function audited<T>(services: AnalystServices, context: AnalystContext, tool: string, detail: Record<string, unknown>, work: () => Promise<T>) {
  const entry = { event: "viper_analyst_call", tool, actorId: context.scope.actorId, ...detail }, started = Date.now();
  try { const result = await work(); services.audit({ ...entry, ok: true, ms: Date.now() - started }); return result; }
  catch (error) { services.audit({ ...entry, ok: false, ms: Date.now() - started }); return toolFailure(error); }
}

function requireDatabase(services: AnalystServices) {
  if (!services.database) throw new DetailedToolError("Analyst database unavailable", "The analyst database is not configured yet. Ask the operator to set it up.");
  return services.database;
}

function registerData(server: McpServer, services: AnalystServices, context: AnalystContext) {
  const annotations = { readOnlyHint: true };
  server.registerTool("analyst_schema", { annotations, inputSchema: z.object({ table: text(64).optional() }).strict(),
    description: "List the tables/views available for analysis, or the columns of one table." }, args =>
    audited(services, context, "analyst_schema", { table: args.table }, async () =>
      reply({ ...await requireDatabase(services).schema(args.table, { ...CHAT_LIMITS, rows: 1000 }) })));
  server.registerTool("analyst_query", { annotations, inputSchema: z.object({ sql: text(20_000) }).strict(),
    description: "Run one read-only MySQL SELECT (max 200 rows, 30 s). Aggregate in SQL; truncated=true means there are more rows. For full row lists use analyst_report." }, args =>
    audited(services, context, "analyst_query", { sql: args.sql }, async () => reply({ ...await requireDatabase(services).query(args.sql, CHAT_LIMITS) })));
}

function registerReport(server: McpServer, services: AnalystServices, context: AnalystContext) {
  server.registerTool("analyst_report", { inputSchema: reportInput, annotations: { readOnlyHint: true },
    description: "Create a styled Excel and/or PDF report; the files are attached to your answer. A table block takes SQL and its rows go straight into the file (Excel up to 50,000 rows, PDF up to 1,000). Excel contains the table blocks only." }, (args, extra) =>
    audited(services, context, "analyst_report", { title: args.title, sql: args.blocks.flatMap(item => item.type === "table" ? [item.sql] : []) }, async () => {
      const tables: { caption: string; rows: number; truncated: boolean; hiddenColumns: string[] }[] = [], blocks: ReportBlock[] = [];
      for (const item of args.blocks) {
        if (item.type !== "table") { blocks.push(item); continue; }
        const limits = args.formats.includes("pdf") ? { ...REPORT_LIMITS, rows: PDF_ROWS } : REPORT_LIMITS;
        const result = await requireDatabase(services).query(item.sql, limits);
        tables.push({ caption: item.caption, rows: result.rows.length, truncated: result.truncated, hiddenColumns: result.hiddenColumns });
        blocks.push(tableBlock(item, result, blocks.length));
      }
      if (args.formats.includes("xlsx") && !tables.length) throw new DetailedToolError("Report failed", "Excel needs at least one table block.");
      const files = await buildReport(context.workspaceRoot, { ...args, blocks }, services.report, extra.signal);
      return reply({ tables, files: files.map(fileName), downloads: await published(files, context.publish) },
        JSON.stringify({ tables, files: files.map(fileName), note: "Files are attached to your answer; name them, do not write links." }));
    }));
}

const fileName = (file: ReportFile) => file.path.split("/").at(-1)!;
function tableBlock(item: { caption: string; sheet?: string | undefined }, result: QueryResult, index: number): ReportBlock {
  return { type: "table", typed: true, caption: item.caption, sheet: item.sheet ?? `Data ${index + 1}`, rows: [result.columns, ...result.rows] };
}
async function published(files: readonly ReportFile[], publish: ArtifactPublisher | undefined) {
  return publish ? Promise.all(files.map(file => publish(file.path))) : [];
}

function registerEmail(server: McpServer, services: AnalystServices, context: AnalystContext) {
  server.registerTool("analyst_email", { inputSchema: emailInput, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    description: "Email a message, optionally with report files made by analyst_report (pass their file names). Only send to addresses the person asking gave in the chat." }, args =>
    audited(services, context, "analyst_email", { to: args.to, files: args.files }, async () => {
      const attachments = await Promise.all(args.files.map(async name => ({ fileName: name, contentType: TYPES[name.split(".").at(-1)!] ?? "application/octet-stream",
        content: await readReport(context.workspaceRoot, name) })));
      const sent: string[] = [], failed: string[] = [];
      for (const to of args.to) {
        try { await services.sendEmail(context.scope, { to, subject: args.subject, body: args.body, attachments }); sent.push(to); }
        catch { failed.push(to); }
      }
      if (!sent.length) throw new DetailedToolError("Email failed", "No email was sent. The mail settings may be missing or the server refused it; ask the operator to check.");
      return reply({ sent, failed });
    }));
}
