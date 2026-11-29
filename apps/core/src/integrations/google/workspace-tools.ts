import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TrustedScope } from "viper-engine";
import { toolFailure } from "../../server/tool-errors.js";
import { call, failed, json, withAccountChoice, type GoogleToolDeps } from "./tools.js";

/**
 * Gmail, Calendar, Contacts and Drive tools for the signed-in account, on the token its Google connection granted.
 * Reads run freely; the tools that send or change data are in GOOGLE_WRITE_TOOLS and need the user's approval.
 */
const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const CALENDAR = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const PEOPLE = "https://people.googleapis.com/v1/people:searchContacts";
const DRIVE = "https://www.googleapis.com/drive/v3/files";
const DRIVE_UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const MAX_BODY = 20_000;

const email = z.string().trim().email().max(254);
const emails = z.array(email).min(1).max(20);
const noBreaks = (value: string) => !/[\r\n]/.test(value);
const subject = z.string().trim().min(1).max(300).refine(noBreaks, "Subject must be one line.");
const messageId = z.string().trim().min(5).max(64).regex(/^[A-Za-z0-9_-]+$/);

const b64url = (text: string) => Buffer.from(text, "utf8").toString("base64url");
/** RFC 2047 so a non-ASCII subject survives; addresses are validated emails without line breaks. */
const encodedSubject = (value: string) => (/^[\x20-\x7E]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`);

export function rawMessage(input: { to: readonly string[]; cc?: readonly string[] | undefined; subject: string; body: string; html?: string | undefined }): string {
  const lines = [`To: ${input.to.join(", ")}`];
  if (input.cc?.length) lines.push(`Cc: ${input.cc.join(", ")}`);
  lines.push(`Subject: ${encodedSubject(input.subject)}`, "MIME-Version: 1.0");
  if (!input.html) {
    lines.push("Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", Buffer.from(input.body, "utf8").toString("base64"));
    return b64url(lines.join("\r\n"));
  }
  const boundary = `viper-${Buffer.from(String(Date.now()) + Math.random(), "utf8").toString("hex").slice(0, 24)}`;
  const b64Lines = (text: string) => Buffer.from(text, "utf8").toString("base64").replace(/.{1,76}/g, "$&\r\n").trimEnd();
  lines.push(`Content-Type: multipart/alternative; boundary="${boundary}"`, "",
    `--${boundary}`, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64Lines(input.body),
    `--${boundary}`, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64Lines(input.html),
    `--${boundary}--`);
  return b64url(lines.join("\r\n"));
}

interface GmailPart { mimeType?: string; body?: { data?: string }; parts?: GmailPart[] }
function plainText(part: GmailPart | undefined): string {
  if (!part) return "";
  if (part.mimeType === "text/plain" && part.body?.data) return Buffer.from(part.body.data, "base64url").toString("utf8");
  for (const child of part.parts ?? []) { const text = plainText(child); if (text) return text; }
  return "";
}
const header = (headers: { name?: string; value?: string }[] | undefined, name: string) => headers?.find((h) => h.name?.toLowerCase() === name)?.value ?? "";

type Run = typeof runTool;

function registerGmail(server: McpServer, deps: GoogleToolDeps, scope: TrustedScope | undefined, run: Run) {
  server.registerTool("gmail_search", {
    description: "Search the connected Gmail with Gmail query syntax (e.g. \"from:ani newer_than:7d\", \"is:unread\"). Returns up to 20 messages: id, from, subject, date, snippet.",
    inputSchema: z.object({ query: z.string().trim().max(300).default(""), maxResults: z.number().int().min(1).max(20).default(10) }).strict(),
    annotations: { readOnlyHint: true },
  }, ({ query, maxResults }) => run(async () => {
    const list = await call(deps, scope, "gmail", `${GMAIL}/messages?maxResults=${maxResults}&q=${encodeURIComponent(query)}`) as { messages?: { id: string }[] };
    const messages = await Promise.all((list.messages ?? []).map(async ({ id }) => {
      const m = await call(deps, scope, "gmail", `${GMAIL}/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`) as { snippet?: string; payload?: { headers?: { name?: string; value?: string }[] } };
      return { id, from: header(m.payload?.headers, "from"), subject: header(m.payload?.headers, "subject"), date: header(m.payload?.headers, "date"), snippet: m.snippet ?? "" };
    }));
    return json({ messages }, `${messages.length} email ditemukan.`);
  }));

  server.registerTool("gmail_read", {
    description: "Read one Gmail message by id (from gmail_search): headers and plain-text body (up to 20,000 characters).",
    inputSchema: z.object({ id: messageId }).strict(),
    annotations: { readOnlyHint: true },
  }, ({ id }) => run(async () => {
    const m = await call(deps, scope, "gmail", `${GMAIL}/messages/${id}?format=full`) as { snippet?: string; payload?: GmailPart & { headers?: { name?: string; value?: string }[] } };
    const full = plainText(m.payload) || (m.snippet ?? ""); const truncated = full.length > MAX_BODY;
    const h = m.payload?.headers;
    return json({ id, from: header(h, "from"), to: header(h, "to"), subject: header(h, "subject"), date: header(h, "date"), body: full.slice(0, MAX_BODY), truncated }, `Email "${header(h, "subject")}" dari ${header(h, "from")}.`);
  }));

  const compose = { to: emails, cc: emails.optional(), subject, body: z.string().min(1).max(MAX_BODY), html: z.string().min(1).max(MAX_BODY * 4).optional() };
  server.registerTool("gmail_send", {
    description: "Send an email from the connected Gmail account (needs the user's approval). body is the plain-text version (required); optional html is sent as the HTML version (multipart/alternative). State recipients, subject and body to the user before calling.",
    inputSchema: z.object(compose).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, (input) => run(async () => {
    const sent = await call(deps, scope, "gmail", `${GMAIL}/messages/send`, { method: "POST", body: JSON.stringify({ raw: rawMessage(input) }) }) as { id?: string; threadId?: string };
    return json({ ok: true, id: sent.id, threadId: sent.threadId, to: input.to }, `Email terkirim ke ${input.to.join(", ")}.`);
  }));

  server.registerTool("gmail_create_draft", {
    description: "Save a plain-text draft in the connected Gmail without sending it (needs the user's approval).",
    inputSchema: z.object(compose).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, (input) => run(async () => {
    const draft = await call(deps, scope, "gmail", `${GMAIL}/drafts`, { method: "POST", body: JSON.stringify({ message: { raw: rawMessage(input) } }) }) as { id?: string };
    return json({ ok: true, draftId: draft.id }, "Draf email disimpan di Gmail.");
  }));
}

interface CalendarTime { dateTime?: string; date?: string }
const whenOf = (time?: CalendarTime) => time?.dateTime ?? time?.date ?? "";
const eventOf = (e: { id?: string; summary?: string; location?: string; start?: CalendarTime; end?: CalendarTime }) =>
  ({ id: e.id ?? "", title: e.summary ?? "", location: e.location ?? "", start: whenOf(e.start), end: whenOf(e.end) });

function registerCalendarContactsDrive(server: McpServer, deps: GoogleToolDeps, scope: TrustedScope | undefined, run: Run) {
  const iso = z.string().trim().min(10).max(40).refine((v) => !Number.isNaN(Date.parse(v)), "Use an ISO 8601 date-time, e.g. 2026-12-01T09:00:00+07:00.");

  server.registerTool("calendar_list_events", {
    description: "List events on the primary Google Calendar between two ISO 8601 times (default: the next 7 days). Up to 50 events.",
    inputSchema: z.object({ from: iso.optional(), to: iso.optional() }).strict(),
    annotations: { readOnlyHint: true },
  }, ({ from, to }) => run(async () => {
    const start = from ? new Date(from) : new Date(); const end = to ? new Date(to) : new Date(start.getTime() + 7 * 86_400_000);
    const data = await call(deps, scope, "calendar", `${CALENDAR}?singleEvents=true&orderBy=startTime&maxResults=50&timeMin=${encodeURIComponent(start.toISOString())}&timeMax=${encodeURIComponent(end.toISOString())}`) as { items?: { id?: string; summary?: string; location?: string; start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string } }[] };
    const events = (data.items ?? []).map(eventOf);
    return json({ events }, `${events.length} acara.`);
  }));

  server.registerTool("calendar_create_event", {
    description: "Create an event on the primary Google Calendar (needs the user's approval). Times are ISO 8601 with a timezone offset. Attendees are notified by Google.",
    inputSchema: z.object({ title: z.string().trim().min(1).max(300), start: iso, end: iso, description: z.string().max(5000).optional(), attendees: z.array(email).max(20).optional() }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, ({ title, start, end, description, attendees }) => run(async () => {
    if (Date.parse(end) <= Date.parse(start)) throw failed("The end time must be after the start time.");
    const created = await call(deps, scope, "calendar", `${CALENDAR}?sendUpdates=all`, { method: "POST", body: JSON.stringify({
      summary: title, description, start: { dateTime: start }, end: { dateTime: end }, attendees: attendees?.map((address) => ({ email: address })) }) }) as { id?: string; htmlLink?: string };
    return json({ ok: true, id: created.id, link: created.htmlLink }, `Acara "${title}" dibuat.`);
  }));

  server.registerTool("contacts_search", {
    description: "Search the connected Google Contacts by name or email prefix. Returns up to 10 contacts with name, emails and phone numbers.",
    inputSchema: z.object({ query: z.string().trim().min(1).max(100) }).strict(),
    annotations: { readOnlyHint: true },
  }, ({ query }) => run(async () => {
    const data = await call(deps, scope, "contacts", `${PEOPLE}?pageSize=10&readMask=names,emailAddresses,phoneNumbers&query=${encodeURIComponent(query)}`) as { results?: { person?: { names?: { displayName?: string }[]; emailAddresses?: { value?: string }[]; phoneNumbers?: { value?: string }[] } }[] };
    const contacts = (data.results ?? []).map(({ person }) => ({ name: person?.names?.[0]?.displayName ?? "", emails: (person?.emailAddresses ?? []).map((e) => e.value ?? ""), phones: (person?.phoneNumbers ?? []).map((p) => p.value ?? "") }));
    return json({ contacts }, `${contacts.length} kontak ditemukan.`);
  }));

  server.registerTool("drive_search", {
    description: "Search Google Drive files by name or full text. Returns up to 20 files: id, name, type, modified time, link.",
    inputSchema: z.object({ query: z.string().trim().min(1).max(200) }).strict(),
    annotations: { readOnlyHint: true },
  }, ({ query }) => run(async () => {
    const escaped = query.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    const data = await call(deps, scope, "drive", `${DRIVE}?pageSize=20&fields=files(id,name,mimeType,modifiedTime,webViewLink)&q=${encodeURIComponent(`(name contains '${escaped}' or fullText contains '${escaped}') and trashed = false`)}`) as { files?: { id?: string; name?: string; mimeType?: string; modifiedTime?: string; webViewLink?: string }[] };
    const files = (data.files ?? []).map((f) => ({ id: f.id ?? "", name: f.name ?? "", type: f.mimeType ?? "", modified: f.modifiedTime ?? "", link: f.webViewLink ?? "" }));
    return json({ files }, `${files.length} file ditemukan.`);
  }));

  server.registerTool("drive_upload_text", {
    description: "Create a new plain-text file in the user's Google Drive (needs the user's approval). Never overwrites an existing file.",
    inputSchema: z.object({ name: z.string().trim().min(1).max(200), content: z.string().min(1).max(100_000) }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, ({ name, content }) => run(async () => {
    const boundary = `viper${Date.now().toString(36)}`;
    const body = [`--${boundary}`, "Content-Type: application/json; charset=UTF-8", "", JSON.stringify({ name, mimeType: "text/plain" }),
      `--${boundary}`, "Content-Type: text/plain; charset=UTF-8", "", content, `--${boundary}--`].join("\r\n");
    const file = await call(deps, scope, "drive", `${DRIVE_UPLOAD}?uploadType=multipart&fields=id,name,webViewLink`, { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body }) as { id?: string; name?: string; webViewLink?: string };
    return json({ ok: true, id: file.id, name: file.name, link: file.webViewLink }, `File "${file.name ?? name}" dibuat di Drive.`);
  }));
}

async function runTool<T>(work: () => Promise<T>) {
  try { return await work(); } catch (error) { return toolFailure(error); }
}

export function registerGoogleWorkspaceTools(plainServer: McpServer, deps: GoogleToolDeps, scope?: TrustedScope) {
  const server = withAccountChoice(plainServer);
  registerGmail(server, deps, scope, runTool);
  registerCalendarContactsDrive(server, deps, scope, runTool);
}
