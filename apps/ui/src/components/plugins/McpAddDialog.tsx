"use client";

import * as React from "react";
import { Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import type { SaveMcpServerInput } from "@/lib/plugins/mcp-api";

interface McpAddDialogProps {
  readonly open: boolean;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onSave: (input: SaveMcpServerInput) => Promise<boolean>;
}

const PRESETS = [
  { label: "Catatan Lokal", id: "catatan", url: "http://127.0.0.1:7001/mcp", tools: "note_list, note_read" },
  { label: "Layanan HTTPS", id: "layanan", url: "https://mcp.contoh.com/sse", tools: "search_docs, read_item" },
] as const;

function sanitizeSlug(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12);
}

function parseToolsList(raw: string): string[] {
  return raw.split(/[\n,]+/).map((t) => t.trim()).filter(Boolean);
}

function PresetBar({ onPick }: { readonly onPick: (id: string, url: string, tools: string) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-[11px] text-muted-foreground">Contoh cepat:</span>
      {PRESETS.map((p) => (
        <button key={p.id} type="button" onClick={() => onPick(p.id, p.url, p.tools)}
          className="rounded-full border border-border bg-muted/40 px-2.5 py-0.5 text-[11px] font-medium text-foreground hover:bg-accent">
          {p.label}
        </button>
      ))}
    </div>
  );
}

function inputClass() {
  return "w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-[var(--brand-viper)]/30";
}

function validateForm(id: string, url: string, tools: string[]): string | null {
  if (!/^[a-z][a-z0-9]{0,11}$/.test(id)) return "Nama singkat harus diawali huruf kecil (maks. 12 huruf/angka).";
  if (!url.startsWith("https://") && !/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\b/i.test(url)) {
    return "Alamat server wajib HTTPS (atau http://localhost / 127.0.0.1 untuk server lokal).";
  }
  if (tools.length === 0) return "Isi minimal 1 nama alat/tool yang diizinkan.";
  return null;
}

/** Friendly non-technical dialog to connect an external service (MCP Server). */
export function McpAddDialog({ open, busy, onClose, onSave }: McpAddDialogProps) {
  const [id, setId] = React.useState("");
  const [url, setUrl] = React.useState("");
  const [toolsText, setToolsText] = React.useState("");
  const [readOnlyAll, setReadOnlyAll] = React.useState(true);
  const [localError, setLocalError] = React.useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = sanitizeSlug(id);
    const tools = parseToolsList(toolsText);
    const err = validateForm(cleanId, url.trim(), tools);
    if (err) { setLocalError(err); return; }
    setLocalError(null);
    const ok = await onSave({
      id: cleanId, url: url.trim(), allow: tools, readOnly: readOnlyAll ? tools : [], roles: ["owner"], authKind: "none",
    });
    if (ok) { setId(""); setUrl(""); setToolsText(""); onClose(); }
  };

  return (
    <Modal open={open} onClose={onClose} title="Tambah Layanan / Server MCP"
      description="Hubungkan layanan eksternal agar alatnya dapat dipakai Viper tanpa mengedit file konfigurasi."
      closeLabel="Batal" className="max-w-md">
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5 pt-1 text-xs">
        <PresetBar onPick={(pid, purl, ptools) => { setId(pid); setUrl(purl); setToolsText(ptools); setLocalError(null); }} />
        <McpFormFields
          id={id} url={url} toolsText={toolsText} readOnlyAll={readOnlyAll}
          onId={setId} onUrl={setUrl} onTools={setToolsText} onReadOnly={setReadOnlyAll}
        />
        {localError ? <p role="alert" className="text-xs text-destructive">{localError}</p> : null}
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={busy}>Batal</Button>
          <Button type="submit" size="sm" disabled={busy} className="gap-1.5">
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
            Simpan Layanan
          </Button>
        </div>
      </form>
    </Modal>
  );
}

interface McpFormFieldsProps {
  readonly id: string;
  readonly url: string;
  readonly toolsText: string;
  readonly readOnlyAll: boolean;
  readonly onId: (value: string) => void;
  readonly onUrl: (value: string) => void;
  readonly onTools: (value: string) => void;
  readonly onReadOnly: (value: boolean) => void;
}

function McpFormFields({ id, url, toolsText, readOnlyAll, onId, onUrl, onTools, onReadOnly }: McpFormFieldsProps) {
  return (
    <>
      <div>
        <label htmlFor="mcp-name" className="mb-1 block font-semibold">Nama Singkat Layanan</label>
        <input id="mcp-name" value={id} onChange={(e) => onId(e.target.value)} placeholder="misal: catatan atau jira" className={inputClass()} />
        <p className="mt-1 text-[11px] text-muted-foreground">Huruf kecil tanpa spasi (otomatis dirapikan saat disimpan).</p>
      </div>
      <div>
        <label htmlFor="mcp-url" className="mb-1 block font-semibold">Alamat Server (URL)</label>
        <input id="mcp-url" value={url} onChange={(e) => onUrl(e.target.value)} placeholder="https://... atau http://127.0.0.1:7001/mcp" className={inputClass()} />
      </div>
      <div>
        <label htmlFor="mcp-tools" className="mb-1 block font-semibold">Alat yang Diizinkan</label>
        <textarea id="mcp-tools" rows={2} value={toolsText} onChange={(e) => onTools(e.target.value)}
          placeholder="misal: note_list, note_read" className={inputClass()} />
        <p className="mt-1 text-[11px] text-muted-foreground">Pisahkan nama alat dengan koma atau baris baru.</p>
      </div>
      <label className="flex items-start gap-2 rounded-xl border border-border/70 bg-muted/30 p-2.5 cursor-pointer">
        <input type="checkbox" checked={readOnlyAll} onChange={(e) => onReadOnly(e.target.checked)} className="mt-0.5" />
        <span>
          <strong className="block text-foreground">Mode Aman (Baca Saja)</strong>
          <span className="text-[11px] text-muted-foreground">Jalankan alat langsung tanpa mengubah/menghapus data. Hilangkan centang bila alat bisa mengubah data.</span>
        </span>
      </label>
    </>
  );
}
