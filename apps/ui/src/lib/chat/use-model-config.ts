"use client";

import * as React from "react";
import { createViperClient } from "@/lib/viper/client";
import { readBrowserToken } from "@/lib/auth/session";
import type { ModelCatalogResponse, SetModelRequest } from "@/lib/viper/types";
import { updatePrefs, usePrefs, type Effort } from "@/lib/prefs";

export const DEFAULT_CATALOG: ModelCatalogResponse = {
  current: { provider: "anthropic", model: "claude-opus-5-5", effort: "medium" },
  providers: [],
  efforts: [
    { id: "low", name: "Low", description: "Eksekusi cepat, CoT minimal" },
    { id: "medium", name: "Medium", description: "Keseimbangan kecepatan & perencanaan" },
    { id: "high", name: "High", description: "Eksplorasi mendalam & perencanaan teliti" },
  ],
};

function getClient() {
  return createViperClient({ baseUrl: process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api", getToken: readBrowserToken });
}

function useCatalogLoader(
  currentEffort: string | undefined,
  setCatalog: React.Dispatch<React.SetStateAction<ModelCatalogResponse>>,
  setLoading: React.Dispatch<React.SetStateAction<boolean>>,
  setError: React.Dispatch<React.SetStateAction<string | null>>,
) {
  React.useEffect(() => {
    let active = true;
    const client = getClient();
    client.getModels().then((data) => {
      if (!active) return;
      setCatalog(data);
      if (data.current.effort && data.current.effort !== currentEffort) {
        updatePrefs({ effort: data.current.effort });
      }
      setError(null);
      setLoading(false);
    }).catch((err) => {
      if (!active) return;
      setError(err instanceof Error ? err.message : "Gagal memuat katalog model");
      setLoading(false);
    });

    const handler = () => {
      client.getModels().then((data) => {
        if (!active) return;
        setCatalog(data);
        setError(null);
        if (data.current.effort && data.current.effort !== currentEffort) {
          updatePrefs({ effort: data.current.effort });
        }
      }).catch(() => undefined);
    };

    window.addEventListener("viper:model-changed", handler);
    return () => {
      active = false;
      window.removeEventListener("viper:model-changed", handler);
    };
  }, [currentEffort, setCatalog, setLoading, setError]);
}

function useSelectModel(
  setCatalog: React.Dispatch<React.SetStateAction<ModelCatalogResponse>>,
  setError: React.Dispatch<React.SetStateAction<string | null>>,
) {
  return React.useCallback(async (payload: SetModelRequest) => {
    try {
      setError(null);
      const client = getClient();
      const res = await client.setModel(payload);
      if (res.ok) {
        const fresh = await client.getModels().catch(() => null);
        if (fresh) setCatalog(fresh);
        else setCatalog((prev) => ({ ...prev, current: res.current }));
        if (res.current.effort) updatePrefs({ effort: res.current.effort as Effort });
        window.dispatchEvent(new CustomEvent("viper:model-changed", { detail: res.current }));
      }
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal mengubah model";
      setError(msg);
      throw err;
    }
  }, [setCatalog, setError]);
}

function useSyncAndConfig(
  setCatalog: React.Dispatch<React.SetStateAction<ModelCatalogResponse>>,
  setError: React.Dispatch<React.SetStateAction<string | null>>,
) {
  const syncModels = React.useCallback(async (provider?: string) => {
    try {
      setError(null);
      const res = await getClient().syncModels(provider);
      if (res.ok && res.catalog) {
        setCatalog(res.catalog);
        window.dispatchEvent(new CustomEvent("viper:model-changed", { detail: res.catalog.current }));
      }
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal menyinkronkan model dari API";
      setError(msg);
      throw err;
    }
  }, [setCatalog, setError]);

  const saveModelConfig = React.useCallback(async (config: string) => {
    try {
      setError(null);
      const res = await getClient().saveModelConfig(config);
      if (res.ok && res.catalog) {
        setCatalog(res.catalog);
        window.dispatchEvent(new CustomEvent("viper:model-changed", { detail: res.catalog.current }));
      }
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal menyimpan konfigurasi model";
      setError(msg);
      throw err;
    }
  }, [setCatalog, setError]);

  return { syncModels, saveModelConfig, getModelConfig: React.useCallback(() => getClient().getModelConfig(), []) };
}

export function useModelConfig() {
  const { effort: currentEffort } = usePrefs();
  const [catalog, setCatalog] = React.useState<ModelCatalogResponse>(DEFAULT_CATALOG);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  useCatalogLoader(currentEffort, setCatalog, setLoading, setError);
  const selectModel = useSelectModel(setCatalog, setError);
  const { syncModels, getModelConfig, saveModelConfig } = useSyncAndConfig(setCatalog, setError);

  return { catalog, loading, error, selectModel, syncModels, getModelConfig, saveModelConfig };
}
