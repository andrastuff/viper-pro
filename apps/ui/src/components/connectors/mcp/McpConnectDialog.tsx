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

export function McpConnectDialog({ open, busy, onClose, onSave }: McpConnectDialogProps) {
  const [name, setName] = React.useState("");
  const [url, setUrl] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [clientId, setClientId] = React.useState("");
  const [clientSecret, setClientSecret] = React.useState("");
  const id = connectorId(name);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const problem = connectorProblem(id, url.trim());
    if (problem) { setError(problem); return; }
    const own = clientId.trim() ? { authKind: "oauth" as const, clientId: clientId.trim(), ...(clientSecret ? { clientSecret } : {}) } : {};
    if (await onSave({ id, url: url.trim(), ...own })) { setName(""); setUrl(""); setClientId(""); setClientSecret(""); setError(null); onClose(); }
  };

  return (
    <Modal open={open} onClose={onClose} title="Tambah konektor MCP" description="Hubungkan server MCP remote. Bila server meminta login, Viper membuka halaman login-nya."
      closeLabel="Tutup" className="max-h-[calc(100dvh-2rem)] max-w-md overflow-y-auto">
      <form onSubmit={(event) => void submit(event)} className="space-y-5 pt-2" noValidate>
        <FormGroup>
          <Field id="mcp-name" label="Nama" hint={name && id !== name ? `Disimpan sebagai "${id || "…"}".` : "Contoh: cloudflare, notion, jira."}>
            <TextInput id="mcp-name" value={name} onChange={(e) => { setName(e.target.value); setError(null); }} placeholder="cloudflare" autoComplete="off" />
          </Field>
          <Field id="mcp-url" label="URL server MCP remote">
            <TextInput id="mcp-url" type="url" inputMode="url" value={url} onChange={(e) => { setUrl(e.target.value); setError(null); }}
              placeholder="https://mcp.domain.com/mcp" autoComplete="off" spellCheck={false} />
          </Field>
        </FormGroup>
        <details className="group rounded-lg border border-border/70 px-3 py-2 text-[13px] [&[open]]:pb-3">
          <summary className="cursor-pointer select-none font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground">Lanjutan: OAuth Client ID</summary>
          <div className="mt-3 space-y-4">
            <p className="text-xs leading-5 text-muted-foreground">Isi hanya bila server tidak mendukung pendaftaran klien otomatis. Biasanya cukup kosong.</p>
            <Field id="mcp-client-id" label="Client ID"><TextInput id="mcp-client-id" value={clientId} onChange={(e) => setClientId(e.target.value)} autoComplete="off" spellCheck={false} /></Field>
            <Field id="mcp-client-secret" label="Client secret (opsional)"><SecretInput id="mcp-client-secret" token value={clientSecret} onChange={setClientSecret} /></Field>
          </div>
        </details>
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
