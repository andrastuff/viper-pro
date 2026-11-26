import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TrustedScope } from "viper-engine";
import type { AuthStore } from "../../auth/store.js";
import { toolFailure } from "../../server/tool-errors.js";
import type { EmailStore } from "./store.js";

export interface EmailMcpDeps {
  readonly accounts: Pick<AuthStore, "byActorId" | "owner">;
  readonly emails: EmailStore;
}

const json = (data: Record<string, unknown>, isError = false) => ({
  isError,
  structuredContent: { kind: "viper_email_v1", ...data },
  content: [{ type: "text" as const, text: String(data.message ?? (isError ? "Email failed." : "Email operation succeeded.")) }],
});

async function resolveAccountId(accounts: Pick<AuthStore, "byActorId" | "owner">, scope?: TrustedScope): Promise<string> {
  if (scope?.actorId) {
    const acc = await accounts.byActorId(scope.actorId);
    if (acc) return acc.id;
  }
  const owner = await accounts.owner();
  if (owner) return owner.id;
  throw new Error("No authenticated account found for Email SMTP.");
}

export function registerEmailTools(server: McpServer, deps: EmailMcpDeps, scope?: TrustedScope) {
  server.registerTool("email_status", {
    description: "Check whether SMTP Email delivery is configured for this account (sender address, host, and default recipient).",
    inputSchema: z.object({}).strict(),
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const accountId = await resolveAccountId(deps.accounts, scope);
      const st = await deps.emails.status(accountId);
      const message = st.connected
        ? `Email SMTP siap (${st.from} via ${st.host}:${st.port}, sumber: ${st.source})${st.defaultRecipient ? `, penerima default: ${st.defaultRecipient}` : ""}.`
        : "Email SMTP belum dikonfigurasi. Atur di Pengaturan → Plugin → Email SMTP atau lewat variabel VIPER_SMTP_*.";
      return json({ ...st, message });
    } catch (error) {
      return toolFailure(error);
    }
  });

  server.registerTool("email_send", {
    description: "Send an email via the configured SMTP account. If `to` is omitted, uses the account's defaultRecipient if configured.",
    inputSchema: z.object({
      to: z.string().trim().max(200).optional(),
      subject: z.string().trim().min(1).max(300),
      body: z.string().trim().min(1).max(20000),
      replyTo: z.string().trim().max(200).optional(),
    }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, async args => {
    try {
      const accountId = await resolveAccountId(deps.accounts, scope);
      const sent = await deps.emails.send(accountId, args);
      return json({ ok: true, to: sent.to, message: `Email berhasil dikirim ke ${sent.to}.` });
    } catch (error) {
      return toolFailure(error);
    }
  });
}
