"use client";

import * as React from "react";
import { Code2, X, Check, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";

interface ModelConfigDialogProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly onSaved: () => void;
  readonly getModelConfig: () => Promise<{ config: string }>;
  readonly saveModelConfig: (config: string) => Promise<{ ok: boolean; message: string }>;
}

function useDialogConfig(isOpen: boolean, getModelConfig: () => Promise<{ config: string }>, isEn: boolean) {
  const [content, setContent] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!isOpen) return;
    let active = true;
    getModelConfig()
      .then((res) => {
        if (!active) return;
        setContent(res.config);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : (isEn ? "Failed to load configuration" : "Gagal memuat konfigurasi"));
        setLoading(false);
      });
    return () => { active = false; };
  }, [isOpen, getModelConfig, isEn]);

  return { content, setContent, loading, error, setError };
}

function DialogHeader({ onClose, isEn }: { readonly onClose: () => void; readonly isEn: boolean }) {
  return (
    <div className="flex items-center justify-between border-b border-border/60 px-5 py-4">
      <div className="flex items-center gap-2.5">
        <div className="flex size-8 items-center justify-center rounded-lg bg-[var(--brand-viper)]/10 text-[var(--brand-viper)]">
          <Code2 className="size-4" />
        </div>
        <div>
          <h3 className="text-base font-semibold text-foreground">{isEn ? "AI Model Configuration Editor" : "Editor Konfigurasi Model AI"}</h3>
          <p className="text-xs text-muted-foreground">
            {isEn ? <>Edit <code>.viper/config/models.json</code> to update the default model catalog</> : <>Edit file <code>.viper/config/models.json</code> untuk memperbarui katalog model default</>}
          </p>
        </div>
      </div>
      <Button variant="ghost" size="icon" onClick={onClose} aria-label={isEn ? "Close" : "Tutup"}><X className="size-4" /></Button>
    </div>
  );
}

function DialogBody({
  content, onChange, loading, error, success, isEn,
}: {
  readonly content: string; readonly onChange: (val: string) => void;
  readonly loading: boolean; readonly error: string | null; readonly success: string | null; readonly isEn: boolean;
}) {
  return (
    <div className="flex-1 overflow-y-auto p-5 space-y-3">
      <p className="text-xs text-muted-foreground leading-relaxed">
        {isEn
          ? "You can add, edit, or remove default models for each provider here. Changes take effect immediately in the dropdown without restarting."
          : "Anda dapat menambah, mengubah, atau menghapus daftar model default untuk setiap provider di sini. Perubahan langsung aktif di dropdown tanpa menunggu pembaruan aplikasi."}
      </p>
      {loading ? (
        <div className="flex h-64 items-center justify-center text-xs text-muted-foreground">{isEn ? "Loading configuration..." : "Memuat konfigurasi..."}</div>
      ) : (
        <textarea value={content} onChange={(e) => onChange(e.target.value)} spellCheck={false}
          className="h-80 w-full rounded-xl border border-border/80 bg-muted/30 p-3.5 font-mono text-xs leading-relaxed text-foreground outline-none transition focus:border-[var(--brand-viper)] focus:ring-2 focus:ring-[var(--brand-viper)]/20 resize-none"
          placeholder='{ "providers": { "anthropic": [], "gemini": [] } }' />
      )}
      {error && <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-2.5 text-xs text-destructive"><AlertCircle className="size-4 shrink-0" /><span>{error}</span></div>}
      {success && <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs text-emerald-600 dark:text-emerald-400"><Check className="size-4 shrink-0" /><span>{success}</span></div>}
    </div>
  );
}

export function ModelConfigDialog({ isOpen, onClose, onSaved, getModelConfig, saveModelConfig }: ModelConfigDialogProps) {
  const { locale } = useI18n();
  const isEn = locale === "en";
  const { content, setContent, loading, error, setError } = useDialogConfig(isOpen, getModelConfig, isEn);
  const [saving, setSaving] = React.useState(false);
  const [success, setSuccess] = React.useState<string | null>(null);

  if (!isOpen) return null;

  const handleSave = async () => {
    setError(null);
    try { JSON.parse(content); } catch { return setError(isEn ? "Invalid JSON format. Check commas, brackets, and quotes." : "Format JSON tidak valid. Periksa tanda koma, kurung, dan tanda kutip."); }
    setSaving(true);
    try {
      const res = await saveModelConfig(content);
      setSuccess(res.message || (isEn ? "Model configuration saved" : "Konfigurasi model berhasil disimpan"));
      setSaving(false);
      onSaved();
      setTimeout(onClose, 1000);
    } catch (err) {
      setError(err instanceof Error ? err.message : (isEn ? "Failed to save configuration" : "Gagal menyimpan konfigurasi"));
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm animate-in fade-in-0 duration-150">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-2xl border border-border/80 bg-background shadow-2xl overflow-hidden">
        <DialogHeader onClose={onClose} isEn={isEn} />
        <DialogBody content={content} onChange={setContent} loading={loading} error={error} success={success} isEn={isEn} />
        <div className="flex items-center justify-end gap-2 border-t border-border/60 px-5 py-3.5 bg-muted/20">
          <Button variant="outline" size="sm" onClick={onClose} disabled={saving}>{isEn ? "Cancel" : "Batal"}</Button>
          <Button size="sm" onClick={handleSave} disabled={loading || saving}>{saving ? (isEn ? "Saving..." : "Menyimpan...") : (isEn ? "Save & Apply" : "Simpan & Terapkan")}</Button>
        </div>
      </div>
    </div>
  );
}
