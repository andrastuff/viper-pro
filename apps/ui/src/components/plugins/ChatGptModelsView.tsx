"use client";

import { Check, CheckCircle2 } from "lucide-react";
import { useModelConfig } from "@/lib/chat/use-model-config";
import type { ChatGptStatus } from "@/lib/plugins/chatgpt-api";
import { cn } from "@/lib/utils";

export function ChatGptModelsView({ status }: { readonly status: ChatGptStatus | null }) {
  const { catalog, loading, error } = useModelConfig();
  const models = catalog.providers.find(provider => provider.id === "chatgpt")?.models ?? [];
  return <div className="space-y-4">
    <ChatGptStatusBanner status={status} />
    <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
      {models.map(model => <div key={model.id} className="flex items-center justify-between rounded-xl border border-border/60 bg-background/80 p-3">
        <div className="min-w-0 pr-3"><div className="text-xs font-semibold">{model.name}</div>
          {model.description ? <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{model.description}</p> : null}</div>
        {catalog.current.provider === "chatgpt" && catalog.current.model === model.id ? <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-600"><Check className="size-3" /> Aktif di Chat</span> : null}
      </div>)}
      {!models.length ? <p className="text-xs text-muted-foreground">{loading ? "Memuat model..." : error ? "Tidak dapat memuat model." : "Belum ada model yang tersedia."}</p> : null}
    </div>
  </div>;
}

function ChatGptStatusBanner({ status }: { readonly status: ChatGptStatus | null }) {
  return <div className={cn("rounded-2xl border p-3.5 text-xs", status?.connected
    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
    : "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300")}>
    <div className="flex items-center gap-2 font-semibold">
      {status?.connected ? <CheckCircle2 className="size-4 text-emerald-600" /> : null}
      {status?.connected ? `ChatGPT terhubung${status.email ? ` sebagai ${status.email}` : ""}` : "ChatGPT belum terhubung"}
    </div>
    <p className="mt-1 text-[11px] text-muted-foreground">Pilih model melalui pemilih model di chat.</p>
  </div>;
}
