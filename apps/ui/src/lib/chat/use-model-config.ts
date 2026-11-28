"use client";

import * as React from "react";
import { createViperClient } from "@/lib/viper/client";
import { readBrowserToken } from "@/lib/auth/session";
import type { ModelCatalogResponse, SetModelRequest } from "@/lib/viper/types";
import { updatePrefs, type Effort } from "@/lib/prefs";

export const DEFAULT_CATALOG: ModelCatalogResponse = {
  current: { provider: "anthropic", model: "claude-opus-5-5", effort: "medium" },
  providers: [],
  efforts: [
    { id: "low", name: "Low", description: "Eksekusi cepat, CoT minimal" },
    { id: "medium", name: "Medium", description: "Keseimbangan kecepatan & perencanaan" },
    { id: "high", name: "High", description: "Eksplorasi mendalam & penalaran komprehensif" },
  ],
};

interface ModelConfigSnapshot {
  readonly catalog: ModelCatalogResponse;
  readonly loading: boolean;
  readonly error: string | null;
}

const DEFAULT_SNAPSHOT: ModelConfigSnapshot = {
  catalog: DEFAULT_CATALOG,
  loading: true,
  error: null,
};

let snapshot: ModelConfigSnapshot = DEFAULT_SNAPSHOT;
let loaded = false;
let inFlight: Promise<void> | null = null;
let eventAttached = false;
let suppressExternalEvent = false;
let lastSyncedEffort: Effort | null = null;
const listeners = new Set<() => void>();

function getClient() {
  return createViperClient({ baseUrl: process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api", getToken: readBrowserToken });
}

function setSnapshot(patch: Partial<ModelConfigSnapshot>) {
  snapshot = { ...snapshot, ...patch };
  for (const listener of listeners) listener();
}

function syncEffortPref(effort: Effort | undefined) {
  if (effort && effort !== lastSyncedEffort) {
    lastSyncedEffort = effort;
    updatePrefs({ effort });
  }
}

function emitModelChanged(detail: ModelCatalogResponse["current"]) {
  if (typeof window === "undefined") return;
  suppressExternalEvent = true;
  try {
    window.dispatchEvent(new CustomEvent("viper:model-changed", { detail }));
  } finally {
    suppressExternalEvent = false;
  }
}

export function refreshModelCatalog(): Promise<void> {
  if (inFlight) return inFlight;
  inFlight = getClient()
    .getModels()
    .then((data) => {
      loaded = true;
      setSnapshot({ catalog: data, error: null, loading: false });
      syncEffortPref(data.current.effort);
    })
    .catch((err) => {
      loaded = true;
      setSnapshot({
        error: err instanceof Error ? err.message : "Gagal memuat katalog model",
        loading: false,
      });
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

function onModelChangedEvent() {
  if (suppressExternalEvent) return;
  void refreshModelCatalog();
}

function ensureSubscribed() {
  if (typeof window === "undefined" || eventAttached) return;
  eventAttached = true;
  window.addEventListener("viper:model-changed", onModelChangedEvent);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getSnapshot = () => snapshot;
const getServerSnapshot = () => DEFAULT_SNAPSHOT;

/** Tests only: reset module-level store state between specs. */
export function resetModelConfigStore() {
  if (typeof window !== "undefined" && eventAttached) {
    window.removeEventListener("viper:model-changed", onModelChangedEvent);
    eventAttached = false;
  }
  snapshot = DEFAULT_SNAPSHOT;
  loaded = false;
  inFlight = null;
  suppressExternalEvent = false;
  lastSyncedEffort = null;
  listeners.clear();
}

async function selectModelAction(payload: SetModelRequest) {
  try {
    setSnapshot({ error: null });
    const client = getClient();
    const res = await client.setModel(payload);
    if (res.ok) {
      const fresh = await client.getModels().catch(() => null);
      if (fresh) {
        loaded = true;
        setSnapshot({ catalog: fresh, loading: false });
      } else {
        setSnapshot({ catalog: { ...snapshot.catalog, current: res.current } });
      }
      if (res.current.effort) {
        lastSyncedEffort = res.current.effort as Effort;
        updatePrefs({ effort: res.current.effort as Effort });
      }
      emitModelChanged(res.current);
    }
    return res;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gagal mengubah model";
    setSnapshot({ error: msg });
    throw err;
  }
}

async function syncModelsAction(provider?: string) {
  try {
    setSnapshot({ error: null });
    const res = await getClient().syncModels(provider);
    if (res.ok && res.catalog) {
      loaded = true;
      setSnapshot({ catalog: res.catalog, loading: false });
      syncEffortPref(res.catalog.current.effort);
      emitModelChanged(res.catalog.current);
    }
    return res;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gagal menyinkronkan model dari API";
    setSnapshot({ error: msg });
    throw err;
  }
}

async function saveModelConfigAction(config: string) {
  try {
    setSnapshot({ error: null });
    const res = await getClient().saveModelConfig(config);
    if (res.ok && res.catalog) {
      loaded = true;
      setSnapshot({ catalog: res.catalog, loading: false });
      syncEffortPref(res.catalog.current.effort);
      emitModelChanged(res.catalog.current);
    }
    return res;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gagal menyimpan konfigurasi model";
    setSnapshot({ error: msg });
    throw err;
  }
}

const getModelConfigAction = () => getClient().getModelConfig();

export function useModelConfig() {
  const state = React.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  React.useEffect(() => {
    ensureSubscribed();
    if (!loaded && !inFlight) void refreshModelCatalog();
  }, []);

  return {
    catalog: state.catalog,
    loading: state.loading,
    error: state.error,
    selectModel: selectModelAction,
    syncModels: syncModelsAction,
    getModelConfig: getModelConfigAction,
    saveModelConfig: saveModelConfigAction,
  };
}
