import { AsyncLocalStorage } from "node:async_hooks";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TrustedScope } from "viper-engine";
import type { AuthStore } from "../../auth/store.js";
import { toolFailure } from "../../server/tool-errors.js";
import { DetailedToolError } from "../../tools/os/tool-error.js";
import type { GoogleCredentials } from "./credentials.js";
import { GoogleOAuthError, servicesIn, type GoogleService } from "./oauth.js";

/**
 * Built-in Google Sheets and Docs tools for the signed-in account, using the token its own Google connection granted
 * (Settings → Plugins). Reads run freely; every tool that changes a file is listed in GOOGLE_WRITE_TOOLS and needs the
 * user's approval (tool-policy.ts). Only the connected account's own files are reachable, never another user's.
 */
export const GOOGLE_WRITE_TOOLS = ["sheets_update_values", "sheets_append_rows", "docs_append_text", "gmail_send", "gmail_create_draft", "calendar_create_event", "drive_upload_text"] as const;

export interface GoogleToolDeps {
  readonly accounts: Pick<AuthStore, "byActorId">;
  readonly google: Pick<GoogleCredentials, "accessToken"> & Partial<Pick<GoogleCredentials, "list">>;
  readonly fetcher?: typeof fetch;
}

const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";
const DOCS = "https://docs.googleapis.com/v1/documents";
const MAX_CELLS = 5_000;
const MAX_TEXT = 60_000;

export const json = (data: Record<string, unknown>, text: string) => ({
  structuredContent: { kind: "viper_google_v1", ...data },
  content: [{ type: "text" as const, text }],
});

/** Messages below never contain tokens or request bodies, so they are safe to show the model (and let it explain the problem). */
export const failed = (detail: string) => new DetailedToolError("Google request failed.", detail);

/** Spreadsheet and document ids are opaque tokens; refusing anything else keeps a model from steering the URL. */
const fileId = z.string().trim().min(10).max(120).regex(/^[A-Za-z0-9_-]+$/, "Use the file id from the Google address (the part after /d/).");
const range = z.string().trim().min(1).max(200);
const cell = z.union([z.string().max(5000), z.number(), z.boolean(), z.null()]);

/** The Google account (email) the running tool call asked for; unset means the user's default account. */
const chosenAccount = new AsyncLocalStorage<string | undefined>();
const accountField = z.string().trim().email().max(254).optional()
  .describe("Which connected Google account to use (its email). Omit for the default account; google_accounts lists them.");
const ACCOUNT_NOTE = " Optional `account` (email) picks which connected Google account to use; the default account otherwise.";

type ToolHandler = (args: Record<string, unknown>, extra: unknown) => unknown;
interface ToolConfig { description?: string; inputSchema?: z.ZodObject<z.ZodRawShape> }

/**
 * Gives every tool registered on the returned server an optional `account` argument, without each tool knowing about it:
 * the choice travels with the call (AsyncLocalStorage) to `call()`, which asks for that account's token.
 */
export function withAccountChoice(server: McpServer): McpServer {
  return new Proxy(server, {
    get(target, property) {
      const value = Reflect.get(target, property, target) as unknown;
      if (property !== "registerTool") return typeof value === "function" ? value.bind(target) : value;
      return (name: string, config: ToolConfig, handler: ToolHandler) => {
        const next = { ...config, ...(config.description ? { description: config.description + ACCOUNT_NOTE } : {}),
          ...(config.inputSchema ? { inputSchema: config.inputSchema.extend({ account: accountField }) } : {}) };
        return (target.registerTool as unknown as (n: string, c: unknown, h: ToolHandler) => unknown).call(target, name, next, (args, extra) => {
          const { account, ...rest } = args as { account?: string } & Record<string, unknown>;
          return chosenAccount.run(account, () => handler(rest, extra) as unknown);
        });
      };
    },
  });
}

async function accountOf(accounts: GoogleToolDeps["accounts"], scope?: TrustedScope): Promise<string> {
  const account = scope?.actorId ? await accounts.byActorId(scope.actorId) : null;
  if (!account?.onboarded) throw failed("Sign in to Viper to use Google tools.");
  return account.id;
}

export async function call(deps: GoogleToolDeps, scope: TrustedScope | undefined, needs: GoogleService, url: string, init: RequestInit = {}): Promise<unknown> {
  const accountId = await accountOf(deps.accounts, scope);
  const fetcher = deps.fetcher ?? fetch;
  const send = async (rejected?: string) => {
    const token = await deps.google.accessToken(accountId, [needs], rejected, chosenAccount.getStore()).catch((error: unknown) => {
      if (error instanceof GoogleOAuthError) throw failed(`${error.message} (${error.code})`);
      throw failed("Google could not be reached. Try again.");
    });
    const response = await fetcher(url, { ...init, headers: { "Content-Type": "application/json", ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
    return { response, token };
  };
  let { response, token } = await send();
  if (response.status === 401) ({ response } = await send(token)); // one retry with a fresh token
  const body = await response.json().catch(() => ({})) as { error?: { message?: unknown; status?: unknown } };
  if (!response.ok) {
    const reason = typeof body.error?.message === "string" ? body.error.message.slice(0, 300) : `HTTP ${response.status}`;
    throw failed(`Google ${needs} API (HTTP ${response.status}): ${reason}`);
  }
  return body;
}

const a1 = (value: string) => encodeURIComponent(value);

interface GridProperties { rowCount?: number; columnCount?: number }
interface SheetProperties { title?: string; sheetId?: number; gridProperties?: GridProperties }
const sizeOf = (grid?: GridProperties) => ({ rows: grid?.rowCount ?? 0, columns: grid?.columnCount ?? 0 });
const tabOf = ({ properties: p }: { properties?: SheetProperties }) => ({ title: p?.title ?? "", sheetId: p?.sheetId ?? 0, ...sizeOf(p?.gridProperties) });

interface DocElement { paragraph?: { elements?: { textRun?: { content?: string } }[] }; table?: { tableRows?: { tableCells?: { content?: unknown[] }[] }[] } }

const elementText = (item: DocElement): string[] => (item.paragraph?.elements ?? []).map((part) => part.textRun?.content ?? "").filter(Boolean);
const cellsOf = (item: DocElement) => (item.table?.tableRows ?? []).flatMap((row) => row.tableCells ?? []);

/** Plain text of a Docs body (paragraph text runs, table cells), bounded. */
export function documentText(doc: { body?: { content?: unknown[] } }): string {
  const out: string[] = [];
  const walk = (elements: unknown[] | undefined) => {
    for (const element of elements ?? []) {
      const item = element as DocElement;
      out.push(...elementText(item));
      for (const cell of cellsOf(item)) walk(cell.content);
    }
  };
  walk(doc.body?.content);
  return out.join("");
}

/** google_accounts: lets the model see which Google accounts it may name in the `account` argument of any Google tool. */
function registerAccountsTool(server: McpServer, deps: GoogleToolDeps, scope: TrustedScope | undefined) {
  server.registerTool("google_accounts", {
    description: "List the Google accounts connected in Settings → Plugins (email, enabled services, which one is the default). Pass an email as `account` to any Google tool to use that account.",
    inputSchema: z.object({}).strict(),
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const accountId = await accountOf(deps.accounts, scope);
      const { default: preferred, items } = await (deps.google.list?.(accountId) ?? Promise.resolve({ default: null, items: [] }));
      const accounts = items.map((item) => ({ email: item.email, services: servicesIn(item.scopes), isDefault: item.email === preferred }));
      return json({ accounts }, accounts.length ? `${accounts.length} akun Google: ${accounts.map((a) => a.email + (a.isDefault ? " (default)" : "")).join(", ")}.` : "Belum ada akun Google yang terhubung.");
    } catch (error) { return toolFailure(error); }
  });
}

async function runTool<T>(work: () => Promise<T>) {
  try { return await work(); } catch (error) { return toolFailure(error); }
}
type Run = typeof runTool;

function registerSheetsTools(server: McpServer, deps: GoogleToolDeps, scope: TrustedScope | undefined, run: Run) {
  server.registerTool("sheets_get", {
    description: "Read a Google Sheets spreadsheet's title and its sheet tabs (names, row and column counts). Needs Google Sheets connected in Settings → Plugins.",
    inputSchema: z.object({ spreadsheetId: fileId }).strict(),
    annotations: { readOnlyHint: true },
  }, ({ spreadsheetId }) => run(async () => {
    const data = await call(deps, scope, "sheets", `${SHEETS}/${spreadsheetId}?fields=properties.title,sheets.properties(title,sheetId,gridProperties)`) as {
      properties?: { title?: string }; sheets?: { properties?: { title?: string; sheetId?: number; gridProperties?: { rowCount?: number; columnCount?: number } } }[] };
    const tabs = (data.sheets ?? []).map(tabOf);
    return json({ title: data.properties?.title ?? "", tabs }, `${data.properties?.title ?? "Spreadsheet"}: ${tabs.map((tab) => `${tab.title} (${tab.rows}×${tab.columns})`).join(", ")}`);
  }));

  server.registerTool("sheets_read_values", {
    description: "Read cell values from a spreadsheet range in A1 notation, e.g. \"Sheet1!A1:D20\". Returns up to 5,000 cells.",
    inputSchema: z.object({ spreadsheetId: fileId, range }).strict(),
    annotations: { readOnlyHint: true },
  }, ({ spreadsheetId, range: where }) => run(async () => {
    const data = await call(deps, scope, "sheets", `${SHEETS}/${spreadsheetId}/values/${a1(where)}?valueRenderOption=FORMATTED_VALUE`) as { range?: string; values?: unknown[][] };
    const rows: unknown[][] = []; let cells = 0; let truncated = false;
    for (const row of data.values ?? []) {
      if (cells + row.length > MAX_CELLS) { truncated = true; break; }
      rows.push(row); cells += row.length;
    }
    return json({ range: data.range ?? where, values: rows, truncated }, `${data.range ?? where}: ${rows.length} baris, ${cells} sel${truncated ? " (dipotong)" : ""}.`);
  }));

  const values = z.array(z.array(cell).max(200)).min(1).max(1000).refine((rows) => rows.reduce((sum, row) => sum + row.length, 0) <= MAX_CELLS, `At most ${MAX_CELLS} cells.`);

  server.registerTool("sheets_update_values", {
    description: "Overwrite the cells of a spreadsheet range with new values (needs the user's approval). Existing values in that range are replaced.",
    inputSchema: z.object({ spreadsheetId: fileId, range, values }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  }, ({ spreadsheetId, range: where, values: rows }) => run(async () => {
    const data = await call(deps, scope, "sheets", `${SHEETS}/${spreadsheetId}/values/${a1(where)}?valueInputOption=USER_ENTERED`,
      { method: "PUT", body: JSON.stringify({ range: where, majorDimension: "ROWS", values: rows }) }) as { updatedCells?: number; updatedRange?: string };
    return json({ ok: true, updatedRange: data.updatedRange, updatedCells: data.updatedCells ?? 0 }, `${data.updatedCells ?? 0} sel diperbarui di ${data.updatedRange ?? where}.`);
  }));

  server.registerTool("sheets_append_rows", {
    description: "Append rows after the last row of a table in a sheet (needs the user's approval). Does not change existing rows.",
    inputSchema: z.object({ spreadsheetId: fileId, range, values }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, ({ spreadsheetId, range: where, values: rows }) => run(async () => {
    const data = await call(deps, scope, "sheets", `${SHEETS}/${spreadsheetId}/values/${a1(where)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
      { method: "POST", body: JSON.stringify({ majorDimension: "ROWS", values: rows }) }) as { updates?: { updatedRows?: number; updatedRange?: string } };
    return json({ ok: true, updatedRange: data.updates?.updatedRange, updatedRows: data.updates?.updatedRows ?? 0 }, `${data.updates?.updatedRows ?? 0} baris ditambahkan di ${data.updates?.updatedRange ?? where}.`);
  }));
}

function registerDocsTools(server: McpServer, deps: GoogleToolDeps, scope: TrustedScope | undefined, run: Run) {
  server.registerTool("docs_read", {
    description: "Read a Google Docs document: title and plain text (up to 60,000 characters). Needs Google Docs connected in Settings → Plugins.",
    inputSchema: z.object({ documentId: fileId }).strict(),
    annotations: { readOnlyHint: true },
  }, ({ documentId }) => run(async () => {
    const doc = await call(deps, scope, "docs", `${DOCS}/${documentId}`) as { title?: string; body?: { content?: unknown[] } };
    const full = documentText(doc); const truncated = full.length > MAX_TEXT;
    const text = truncated ? full.slice(0, MAX_TEXT) : full;
    return json({ title: doc.title ?? "", text, truncated }, `${doc.title ?? "Dokumen"}: ${text.length} karakter${truncated ? " (dipotong)" : ""}.`);
  }));

  server.registerTool("docs_append_text", {
    description: "Append text at the end of a Google Docs document (needs the user's approval). Existing content is not changed.",
    inputSchema: z.object({ documentId: fileId, text: z.string().min(1).max(20_000) }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, ({ documentId, text }) => run(async () => {
    await call(deps, scope, "docs", `${DOCS}/${documentId}:batchUpdate`, { method: "POST",
      body: JSON.stringify({ requests: [{ insertText: { endOfSegmentLocation: {}, text } }] }) });
    return json({ ok: true, characters: text.length }, `${text.length} karakter ditambahkan ke dokumen.`);
  }));
}

export function registerGoogleTools(plainServer: McpServer, deps: GoogleToolDeps, scope?: TrustedScope) {
  registerAccountsTool(plainServer, deps, scope);
  const server = withAccountChoice(plainServer);
  const run = runTool;
  registerSheetsTools(server, deps, scope, run);
  registerDocsTools(server, deps, scope, run);
}
