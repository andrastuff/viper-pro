import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TrustedScope } from "viper-engine";
import type { AuthStore } from "../../auth/store.js";
import { toolFailure } from "../../server/tool-errors.js";
import { DetailedToolError } from "../../tools/os/tool-error.js";
import type { GoogleCredentials } from "./credentials.js";
import { GoogleOAuthError, type GoogleService } from "./oauth.js";

/**
 * Built-in Google Sheets and Docs tools for the signed-in account, using the token its own Google connection granted
 * (Settings → Plugins). Reads run freely; every tool that changes a file is listed in GOOGLE_WRITE_TOOLS and needs the
 * user's approval (tool-policy.ts). Only the connected account's own files are reachable, never another user's.
 */
export const GOOGLE_WRITE_TOOLS = ["sheets_update_values", "sheets_append_rows", "docs_append_text", "gmail_send", "gmail_create_draft", "calendar_create_event", "drive_upload_text"] as const;

export interface GoogleToolDeps {
  readonly accounts: Pick<AuthStore, "byActorId">;
  readonly google: Pick<GoogleCredentials, "accessToken">;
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

async function accountOf(accounts: GoogleToolDeps["accounts"], scope?: TrustedScope): Promise<string> {
  const account = scope?.actorId ? await accounts.byActorId(scope.actorId) : null;
  if (!account?.onboarded) throw failed("Sign in to Viper to use Google tools.");
  return account.id;
}

export async function call(deps: GoogleToolDeps, scope: TrustedScope | undefined, needs: GoogleService, url: string, init: RequestInit = {}): Promise<unknown> {
  const accountId = await accountOf(deps.accounts, scope);
  const fetcher = deps.fetcher ?? fetch;
  const send = async (rejected?: string) => {
    const token = await deps.google.accessToken(accountId, [needs], rejected).catch((error: unknown) => {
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

/** Plain text of a Docs body (paragraph text runs, table cells), bounded. */
export function documentText(doc: { body?: { content?: unknown[] } }): string {
  const out: string[] = [];
  const walk = (elements: unknown[] | undefined) => {
    for (const element of elements ?? []) {
      const item = element as { paragraph?: { elements?: { textRun?: { content?: string } }[] }; table?: { tableRows?: { tableCells?: { content?: unknown[] }[] }[] } };
      for (const part of item.paragraph?.elements ?? []) if (part.textRun?.content) out.push(part.textRun.content);
      for (const row of item.table?.tableRows ?? []) for (const tableCell of row.tableCells ?? []) walk(tableCell.content);
    }
  };
  walk(doc.body?.content);
  return out.join("");
}

export function registerGoogleTools(server: McpServer, deps: GoogleToolDeps, scope?: TrustedScope) {
  const run = async <T>(work: () => Promise<T>) => {
    try { return await work(); } catch (error) { return toolFailure(error); }
  };

  server.registerTool("sheets_get", {
    description: "Read a Google Sheets spreadsheet's title and its sheet tabs (names, row and column counts). Needs Google Sheets connected in Settings → Plugins.",
    inputSchema: z.object({ spreadsheetId: fileId }).strict(),
    annotations: { readOnlyHint: true },
  }, ({ spreadsheetId }) => run(async () => {
    const data = await call(deps, scope, "sheets", `${SHEETS}/${spreadsheetId}?fields=properties.title,sheets.properties(title,sheetId,gridProperties)`) as {
      properties?: { title?: string }; sheets?: { properties?: { title?: string; sheetId?: number; gridProperties?: { rowCount?: number; columnCount?: number } } }[] };
    const tabs = (data.sheets ?? []).map((sheet) => ({ title: sheet.properties?.title ?? "", sheetId: sheet.properties?.sheetId ?? 0,
      rows: sheet.properties?.gridProperties?.rowCount ?? 0, columns: sheet.properties?.gridProperties?.columnCount ?? 0 }));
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
