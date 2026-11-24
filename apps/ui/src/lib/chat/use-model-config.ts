"use client";

import * as React from "react";
import { createViperClient } from "@/lib/viper/client";
import { readBrowserToken } from "@/lib/auth/session";
import type { ModelCatalogResponse, SetModelRequest } from "@/lib/viper/types";
import { updatePrefs, type Effort } from "@/lib/prefs";

export const DEFAULT_CATALOG: ModelCatalogResponse = {
  current: { provider: "anthropic", model: "claude-opus-5-5", effort: "medium" },
  providers: [
    {
      id: "anthropic",
      name: "Anthropic Claude",
      enabled: true,
      models: [
        // Keep in sync with apps/core/src/models/catalog.ts: this list is only shown while core's catalog is unreachable,
        // and core rejects ids that are not in its own catalog.
        { id: "claude-opus-5-5", name: "Claude Opus 5.5", badge: "Recommended", description: "Penalaran mendalam untuk masalah kompleks & arsitektur" },
        { id: "claude-haiku-4-5", name: "Claude Haiku 4.5", badge: "Fast", description: "Kecepatan tinggi, hemat token, dan efisien untuk tugas terarah" },
      ],
    },
    {
      id: "gemini",
      name: "Google Gemini",
      enabled: true,
      models: [
        { id: "gemini-3.5-flash", name: "Gemini 3.5 Flash", badge: "Next-Gen", description: "Performa tinggi, sangat responsif, dan multimodal mutakhir" },
        { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash Lite", badge: "Recommended", description: "Sangat stabil, cepat, dan hemat kuota" },
        { id: "gemini-3.1-flash-lite", name: "Gemini 3.1 Flash Lite", badge: "Fast", description: "Latensi rendah dan keandalan tinggi" },
      ],
    },
    {
      id: "openai",
      name: "OpenAI",
      enabled: false,
      disabledReason: "API key belum dikonfigurasi di .env",
      models: [
        { id: "gpt-4o", name: "GPT-4o", badge: "Flagship", description: "Model serbaguna teks & penalaran" },
        { id: "gpt-4o-mini", name: "GPT-4o Mini", badge: "Lightweight", description: "Cepat dan hemat biaya" },
        { id: "o1", name: "o1", badge: "Reasoning", description: "Penalaran logika mendalam" },
      ],
    },
  ],
  efforts: [
    { id: "low", name: "Low", description: "Eksekusi cepat, CoT minimal" },
    { id: "medium", name: "Medium", description: "Keseimbangan kecepatan & perencanaan" },
    { id: "high", name: "High", description: "Eksplorasi mendalam & perencanaan teliti" },
  ],
};

export function useModelConfig() {
  const [catalog, setCatalog] = React.useState<ModelCatalogResponse>(DEFAULT_CATALOG);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const initialSynced = React.useRef(false);

  React.useEffect(() => {
    let active = true;
    const client = createViperClient({ baseUrl: process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api", getToken: readBrowserToken });
    client.getModels().then((data) => {
      if (!active) return;
      setCatalog(data);
      if (!initialSynced.current && data.current.effort) {
        initialSynced.current = true;
        updatePrefs({ effort: data.current.effort });
      }
      setError(null);
      setLoading(false);
    }).catch((err) => {
      if (!active) return;
      setError(err instanceof Error ? err.message : "Gagal memuat katalog model");
      setLoading(false);
    });

    const handler = (e: Event) => {
      const detail = (e as CustomEvent<ModelCatalogResponse["current"]>).detail;
      if (detail) {
        setCatalog((prev) => ({ ...prev, current: { ...prev.current, ...detail } }));
        if (detail.effort) updatePrefs({ effort: detail.effort as Effort });
      } else {
        client.getModels().then((data) => {
          if (!active) return;
          setCatalog(data);
        }).catch(() => undefined);
      }
    };

    window.addEventListener("viper:model-changed", handler);
    return () => {
      active = false;
      window.removeEventListener("viper:model-changed", handler);
    };
  }, []);

  const selectModel = React.useCallback(async (payload: SetModelRequest) => {
    try {
      setError(null);
      const client = createViperClient({ baseUrl: process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api", getToken: readBrowserToken });
      const res = await client.setModel(payload);
      if (res.ok) {
        setCatalog((prev) => ({ ...prev, current: res.current }));
        if (res.current.effort) updatePrefs({ effort: res.current.effort as Effort });
        window.dispatchEvent(new CustomEvent("viper:model-changed", { detail: res.current }));
      }
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal mengubah model";
      setError(msg);
      throw err;
    }
  }, []);

  return { catalog, loading, error, selectModel };
}
