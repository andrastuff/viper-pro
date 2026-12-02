"use client";

import * as React from "react";
import { Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FormFooter, FormGroup, FormStatus, SecretInput, TextInput } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import type { SaveMcpServerInput } from "@/lib/plugins/mcp-api";

/**
 * Add a custom MCP connector the standard way: a name and the server URL. The server's tools are discovered after
 * saving (every tool is offered; tools the server marks read-only run without approval, the rest ask first) and can be
 * switched off per tool. A server that answers 401 is saved as OAuth; McpLoginButton then runs its login.
 */
export interface McpConnectDialogProps {
  readonly open: boolean;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onSave: (input: SaveMcpServerInput) => Promise<boolean>;
  /** Prefill from the connector catalog (GitHub: own OAuth app; the advanced part opens with its instructions). */
  readonly preset?: { readonly name: string; readonly url: string; readonly ownClient?: { readonly createUrl: string; readonly note: string } };
}

/** A short id from the name: lower-case letters and digits, starting with a letter, at most 12. */
export function connectorId(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/^[0-9]+/, "").slice(0, 12);
}

export function connectorProblem(id: string, url: string): string | null {
  if (!id) return "Isi nama layanan (huruf atau angka).";
  let parsed: URL;
  try { parsed = new URL(url); } catch { return "Alamat server harus URL lengkap, misalnya https://mcp.domain.com/mcp."; }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback)) return "Alamat server wajib HTTPS (atau http://localhost untuk server di komputer ini).";
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return "Alamat server tidak boleh berisi login, parameter (?) atau #.";
  return null;
}

export function McpConnectDialog({ open, busy, onClose, onSave, preset }: McpConnectDialogProps) {
  const [name, setName] = React.useState(preset?.name ?? "");
  const [url, setUrl] = React.useState(preset?.url ?? "");
  const [error, setError] = React.useState<string | null>(null);
  const [clientId, setClientId] = React.useState("");
  const [clientSecret, setClientSecret] = React.useState("");
  const id = connectorId(name);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const problem = connectorProblem(id, url.trim());
    if (problem) { setError(problem); return; }
    if (await onSave({ id, url: url.trim(), ...ownClientInput(clientId, clientSecret) })) { setName(""); setUrl(""); setClientId(""); setClientSecret(""); setError(null); onClose(); }
  };

  return (
    <Modal open={open} onClose={onClose} title="Tambah konektor MCP" description="Hubungkan server MCP remote. Bila server meminta login, Viper membuka halaman login-nya."
      closeLabel="Tutup" className="max-h-[calc(100dvh-2rem)] max-w-md overflow-y-auto">
      <form onSubmit={(event) => void submit(event)} className="space-y-5 pt-2" noValidate>
        <FormGroup>
          <Field id="mcp-name" label="Nama" hint={nameHint(name, id)}>
            <TextInput id="mcp-name" value={name} onChange={(e) => { setName(e.target.value); setError(null); }} placeholder="cloudflare" autoComplete="off" />
          </Field>
          <Field id="mcp-url" label="URL server MCP remote">
            <TextInput id="mcp-url" type="url" inputMode="url" value={url} onChange={(e) => { setUrl(e.target.value); setError(null); }}
              placeholder="https://mcp.domain.com/mcp" autoComplete="off" spellCheck={false} />
          </Field>
        </FormGroup>
        <AdvancedClient ownClient={preset?.ownClient} clientId={clientId} setClientId={setClientId} clientSecret={clientSecret} setClientSecret={setClientSecret} />
        <p className="text-xs leading-5 text-muted-foreground">
          Hanya hubungkan server yang Anda percaya. Alat yang ditandai server sebagai baca-saja berjalan langsung; alat lain meminta persetujuan Anda.
        </p>
        {error ? <FormStatus tone="error">{error}</FormStatus> : null}
        <FormFooter>
          <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={busy}>Batal</Button>
          <Button type="submit" size="sm" disabled={busy}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />} Tambah
          </Button>
        </FormFooter>
      </form>
    </Modal>
  );
}

/** GitHub-like providers: create an OAuth app once with Viper's callback URL, then paste its id and secret. */
function OwnClientSteps({ note, createUrl }: { readonly note: string; readonly createUrl: string }) {
  const callback = typeof window === "undefined" ? "/api/integrations/mcp/callback" : `${window.location.origin}/api/integrations/mcp/callback`;
  return (
    <div className="space-y-2 text-xs leading-5 text-muted-foreground">
      <p>{note}</p>
      <ol className="list-decimal space-y-1 pl-4">
        <li><a href={createUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-foreground underline underline-offset-2">Buat OAuth App</a> (nama dan homepage bebas).</li>
        <li>Authorization callback URL: <code className="break-all rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">{callback}</code></li>
        <li>Salin Client ID, buat client secret, lalu isi di bawah.</li>
      </ol>
    </div>
  );
}

function nameHint(name: string, id: string): string {
  return name && id !== name ? `Disimpan sebagai "${id || "…"}".` : "Contoh: cloudflare, notion, jira.";
}

/** The owner's own OAuth client, sent only when a Client ID is given (the server is then OAuth by definition). */
function ownClientInput(clientId: string, clientSecret: string): Partial<SaveMcpServerInput> {
  if (!clientId.trim()) return {};
  return { authKind: "oauth", clientId: clientId.trim(), ...(clientSecret ? { clientSecret } : {}) };
}

function AdvancedClient({ ownClient, clientId, setClientId, clientSecret, setClientSecret }: {
  readonly ownClient: { readonly createUrl: string; readonly note: string } | undefined; readonly clientId: string; readonly setClientId: (v: string) => void;
  readonly clientSecret: string; readonly setClientSecret: (v: string) => void;
}) {
  return (
    <details open={ownClient ? true : undefined} className="group rounded-lg border border-border/70 px-3 py-2 text-[13px] [&[open]]:pb-3">
      <summary className="cursor-pointer select-none font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground">Lanjutan: OAuth Client ID</summary>
      <div className="mt-3 space-y-4">
        {ownClient ? <OwnClientSteps note={ownClient.note} createUrl={ownClient.createUrl} />
          : <p className="text-xs leading-5 text-muted-foreground">Isi hanya bila server tidak mendukung pendaftaran klien otomatis. Biasanya cukup kosong.</p>}
        <Field id="mcp-client-id" label="Client ID"><TextInput id="mcp-client-id" value={clientId} onChange={(e) => setClientId(e.target.value)} autoComplete="off" spellCheck={false} /></Field>
        <Field id="mcp-client-secret" label="Client secret (opsional)"><SecretInput id="mcp-client-secret" token value={clientSecret} onChange={setClientSecret} /></Field>
      </div>
    </details>
  );
}
