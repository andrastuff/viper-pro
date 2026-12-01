"use client";

import { useModelConfig } from "@/lib/chat/use-model-config";
import type { ChatGptStatus } from "@/lib/plugins/chatgpt-api";
import { FormGroup, FormGroups, FormStatus } from "@/components/ui/form";
import { BridgeModelList, BridgeModelRow, BridgeNote } from "./ModelBridgeParts";

export function ChatGptModelsView({ status }: { readonly status: ChatGptStatus | null }) {
  const { catalog, loading, error } = useModelConfig();
  const models = catalog.providers.find(provider => provider.id === "chatgpt")?.models ?? [];
  const isActive = (id: string) => catalog.current.provider === "chatgpt" && catalog.current.model === id;
  return <FormGroups>
    <FormGroup>
      {status?.connected
        ? <FormStatus tone="ok">ChatGPT terhubung{status.email ? ` sebagai ${status.email}` : ""}</FormStatus>
        : <BridgeNote tone="warn" title="ChatGPT belum terhubung" />}
      <p className="text-xs text-muted-foreground">Pilih model melalui pemilih model di chat.</p>
    </FormGroup>
    <FormGroup>
      {models.length ? <BridgeModelList>
        {models.map(model => <BridgeModelRow key={model.id} name={model.name} description={model.description}
          activeLabel={isActive(model.id) ? "Aktif di Chat" : undefined} />)}
      </BridgeModelList> : <p className="text-xs text-muted-foreground">{loading ? "Memuat model..." : error ? "Tidak dapat memuat model." : "Belum ada model yang tersedia."}</p>}
    </FormGroup>
  </FormGroups>;
}
