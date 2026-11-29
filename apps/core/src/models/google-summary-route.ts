import type { FastifyInstance } from "fastify";
import type { TrustedScope } from "viper-engine";
import type { AuthStore } from "../auth/store.js";
import { call, type GoogleToolDeps } from "../integrations/google/tools.js";
import { internalGuard, ownerScope } from "./internal-guard.js";

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me/messages";
const CALENDAR = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

interface GmailMessage { snippet?: string; payload?: { headers?: { name?: string; value?: string }[] } }
interface CalendarTime { dateTime?: string; date?: string }
type Loaded<T> = { readonly items: T[]; readonly error?: string | undefined };

const messageText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const whenOf = (time?: CalendarTime) => time?.dateTime ?? time?.date ?? "";

/** Up to 10 messages from the last day. A Gmail failure is reported next to whatever was read, not thrown. */
async function loadEmails(deps: GoogleToolDeps, scope: TrustedScope): Promise<Loaded<{ from: string; subject: string; date: string; snippet: string }>> {
  const items: Loaded<{ from: string; subject: string; date: string; snippet: string }>["items"] = [];
  try {
    const list = await call(deps, scope, "gmail", `${GMAIL}?maxResults=10&q=${encodeURIComponent("newer_than:1d")}`) as { messages?: { id: string }[] };
    for (const item of (list.messages ?? []).slice(0, 10)) {
      const m = await call(deps, scope, "gmail", `${GMAIL}/${item.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`) as GmailMessage;
      const hdr = (name: string) => m.payload?.headers?.find(h => h.name?.toLowerCase() === name.toLowerCase())?.value ?? "";
      items.push({ from: hdr("From"), subject: hdr("Subject"), date: hdr("Date"), snippet: m.snippet ?? "" });
    }
    return { items };
  } catch (err) {
    return { items, error: messageText(err) };
  }
}

/** Today's events (local day). A Calendar failure is reported, not thrown. */
async function loadEvents(deps: GoogleToolDeps, scope: TrustedScope): Promise<Loaded<{ summary: string; start: string; end: string }>> {
  try {
    const now = new Date();
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
    const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toISOString();
    const cal = await call(deps, scope, "calendar",
      `${CALENDAR}?singleEvents=true&orderBy=startTime&maxResults=10&timeMin=${encodeURIComponent(startOfDay)}&timeMax=${encodeURIComponent(endOfDay)}`,
    ) as { items?: Array<{ summary?: string; start?: CalendarTime; end?: CalendarTime }> };
    return { items: (cal.items ?? []).map(ev => ({ summary: ev.summary ?? "(Tanpa judul)", start: whenOf(ev.start), end: whenOf(ev.end) })) };
  } catch (err) {
    return { items: [], error: messageText(err) };
  }
}

export function registerGoogleSummaryRoute(
  app: FastifyInstance,
  deps: {
    readonly auth: AuthStore;
    readonly googleDeps: GoogleToolDeps;
  },
) {
  app.post("/api/internal/google-summary", async (request, reply) => {
    if (!internalGuard(request, reply)) return reply;
    const owner = await deps.auth.owner();
    if (!owner) return reply.code(404).send({ ok: false, error: "owner_not_found" });
    const scope = ownerScope(owner);
    const mail = await loadEmails(deps.googleDeps, scope);
    const calendar = await loadEvents(deps.googleDeps, scope);
    return reply.code(200).send({ ok: true, emails: mail.items, events: calendar.items, gmailError: mail.error, calendarError: calendar.error });
  });
}
