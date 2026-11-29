"use client";

import * as React from "react";
import {
  Activity,
  Bot,
  CheckCircle2,
  Plus,
  Puzzle,
  Server,
  Sparkles,
} from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { usePrefs } from "@/lib/prefs";
import { useI18n } from "@/lib/i18n";
import { useModelConfig } from "@/lib/chat/use-model-config";
import { EvalDashboardSection } from "./EvalDashboardSection";
import { readBrowserToken } from "@/lib/auth/session";

interface SystemStatusDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onNewChat?: () => void;
}

interface ServerState {
  coreOk: boolean;
  claudeProConnected: boolean;
  claudeSource?: string;
}

function useSystemStatusData(open: boolean) {
  const [serverState, setServerState] = React.useState<ServerState>({
    coreOk: true,
    claudeProConnected: false,
  });

  React.useEffect(() => {
    if (!open) return;
    let live = true;
    const load = () => {
      const token = readBrowserToken();
      const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
      fetch("/api/pro/integrations/claude", { headers, cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (live && data) {
            setServerState({
              coreOk: true,
              claudeProConnected: Boolean(data.proConnected),
              claudeSource: data.source,
            });
          }
        })
        .catch(() => {});
    };
    load();
    window.addEventListener("viper:model-changed", load);
    return () => {
      live = false;
      window.removeEventListener("viper:model-changed", load);
    };
  }, [open]);

  return serverState;
}

function effortLabel(effort: "low" | "medium" | "high"): string {
  if (effort === "low") return "Cepat (Low)";
  if (effort === "high") return "Mendalam (High)";
  return "Seimbang (Medium)";
}

export function SystemStatusDialog({ open, onClose, onNewChat }: SystemStatusDialogProps) {
  const { effort, approvalMode } = usePrefs();
  const { catalog } = useModelConfig();
  const serverState = useSystemStatusData(open);

  const activeProvider = catalog.providers.find((p) => p.id === catalog.current.provider);
  const activeModel = activeProvider?.models.find((m) => m.id === catalog.current.model);
  const modelName = activeModel?.name ?? catalog.current.model;
  const isAlwaysAllow = approvalMode === "always_allow";

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Status Sistem Viper Pro"
      className="max-h-[calc(100dvh-2rem)] max-w-xl overflow-y-auto p-5"
    >
      <div className="flex flex-col gap-4">
        <StatusHeader />

        <div className="space-y-3">
          <SectionCard title="Model & Penalaran AI" icon={<Bot className="size-4 text-[var(--brand-viper)]" />}>
            <StatusRow label="Model Aktif" value={modelName} badge={activeProvider?.name ?? catalog.current.provider} />
            <StatusRow label="Mode Penalaran" value={effortLabel(effort)} />
            <StatusRow
              label="Mode Eksekusi Alat"
              value={isAlwaysAllow ? "Selalu Izinkan (Otomatis)" : "Konfirmasi Tiap Alat (Manual)"}
              highlight={isAlwaysAllow}
            />
          </SectionCard>

          <SectionCard title="Koneksi & Integrasi" icon={<Puzzle className="size-4 text-indigo-500" />}>
            <StatusRow
              label="Langganan Claude Pro"
              value={serverState.claudeProConnected ? "Terhubung & Aktif" : "Belum Terhubung"}
              badge={serverState.claudeSource === "keychain" ? "Kredensial Lokal" : undefined}
              ok={serverState.claudeProConnected}
            />
            <StatusRow label="Saluran Telegram" value="Tersedia via Bot Plugin" badge="Plugin" />
            <StatusRow label="Tools MCP Aktif" value="18 Tools (Terminal, Browser, Filesystem, OS)" ok />
          </SectionCard>

          <SectionCard title="Runtime & Server" icon={<Server className="size-4 text-emerald-500" />}>
            <StatusRow label="Core Server" value="127.0.0.1:4400" badge="Ready" ok />
            <StatusRow label="UI Dashboard" value="localhost:3100" badge="Ready" ok />
            <StatusRow label="Sandboxing" value="Native Workspace" badge="Local" ok />
          </SectionCard>

          <EvalDashboardSection />
        </div>

        <StatusActions onClose={onClose} onNewChat={onNewChat} />
      </div>
    </Modal>
  );
}

function StatusHeader() {
  return (
    <div className="flex items-center justify-between border-b border-border/60 pb-3">
      <div className="flex items-center gap-2.5">
        <span className="flex size-8 items-center justify-center rounded-xl bg-[var(--brand-viper)]/10 text-[var(--brand-viper)]">
          <Activity className="size-4" />
        </span>
        <div>
          <h2 className="text-base font-bold tracking-tight text-foreground">Status Sistem Viper Pro</h2>
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground mt-0.5">
            <span className="size-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-emerald-600 dark:text-emerald-400 font-medium">Semua Layanan Berjalan Normal</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function StatusActions({ onClose, onNewChat }: { readonly onClose: () => void; readonly onNewChat?: () => void }) {
  const { locale } = useI18n();
  const trigger = (eventKey: string) => {
    onClose();
    setTimeout(() => window.dispatchEvent(new CustomEvent(eventKey)), 50);
  };
  return (
    <div className="flex items-center justify-between pt-2 border-t border-border/60">
      <div className="flex items-center gap-1.5">
        <Button type="button" variant="outline" size="sm" onClick={() => { onClose(); onNewChat?.(); }} className="gap-1.5 text-xs rounded-xl">
          <Plus className="size-3.5" />
          <span>/new</span>
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => trigger("viper:open-plugins")} className="gap-1.5 text-xs rounded-xl">
          <Puzzle className="size-3.5" />
          <span>/plugins</span>
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => trigger("viper:open-skills")} className="gap-1.5 text-xs rounded-xl">
          <Sparkles className="size-3.5" />
          <span>/skills</span>
        </Button>
      </div>
      <Button type="button" size="sm" onClick={onClose} className="rounded-xl">{locale === "en" ? "Close" : "Tutup"}</Button>
    </div>
  );
}

function SectionCard({ title, icon, children }: { readonly title: string; readonly icon: React.ReactNode; readonly children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-border/70 bg-muted/20 p-3 space-y-2">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground px-1">
        {icon}
        <span>{title}</span>
      </div>
      <div className="divide-y divide-border/40 text-xs">{children}</div>
    </div>
  );
}

function StatusRow({ label, value, badge, ok, highlight }: { readonly label: string; readonly value: string; readonly badge?: string; readonly ok?: boolean; readonly highlight?: boolean }) {
  return (
    <div className="flex items-center justify-between py-1.5 px-1">
      <span className="text-muted-foreground">{label}</span>
      <div className="flex items-center gap-1.5 font-medium">
        <span className={highlight ? "text-[var(--brand-viper)]" : "text-foreground"}>{value}</span>
        {badge ? <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground ring-1 ring-border/50">{badge}</span> : null}
        {ok ? <CheckCircle2 className="size-3.5 text-emerald-500 shrink-0" /> : null}
      </div>
    </div>
  );
}
