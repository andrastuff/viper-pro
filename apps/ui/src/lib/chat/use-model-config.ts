"use client";

import * as React from "react";
import { createViperClient } from "@/lib/viper/client";
import { readBrowserToken } from "@/lib/auth/session";
import type { ModelCatalogResponse, ModelProviderId, SetModelRequest } from "@/lib/viper/types";
import { updatePrefs, type Effort } from "@/lib/prefs";

const STORAGE_KEY = "viper:last_model_selection_v1";

export const DEFAULT_CATALOG: ModelCatalogResponse = {
  current: { provider: "" as unknown as ModelProviderId, model: "", effort: "medium" },
  providers: [],
  efforts: [
    { id: "low", name: "Low", description: "Eksekusi cepat, CoT minimal" },
    { id: "medium", name: "Medium", description: "Keseimbangan kecepatan & perencanaan" },
    { id: "high", name: "High", description: "Eksplorasi mendalam & penalaran komprehensif" },
  ],
};

function isValidSelection(parsed: Partial<ModelCatalogResponse["current"]> | null): parsed is ModelCatalogResponse["current"] {
  return Boolean(parsed && typeof parsed.provider === "string" && typeof parsed.model === "string" && parsed.model);
}

function readNumberField(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

function readPersistedSelection(): ModelCatalogResponse["current"] | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) as Partial<ModelCatalogResponse["current"]> | null : null;
    if (!isValidSelection(parsed)) return null;
    const contextWindow = readNumberField(parsed.contextWindow);
    const targetWindow = readNumberField(parsed.targetWindow);
    return {
      provider: parsed.provider as ModelProviderId,
      model: parsed.model,
      effort: parsed.effort ?? "medium",
      ...(contextWindow !== undefined ? { contextWindow } : {}),
      ...(targetWindow !== undefined ? { targetWindow } : {}),
    };
  } catch { return null; }
}

function writePersistedSelection(current: ModelCatalogResponse["current"]): void {
  if (typeof window === "undefined" || !current.model) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
      provider: current.provider,
      model: current.model,
      ...(current.effort ? { effort: current.effort } : {}),
      ...(current.contextWindow !== undefined ? { contextWindow: current.contextWindow } : {}),
      ...(current.targetWindow !== undefined ? { targetWindow: current.targetWindow } : {}),
    }));
  } catch { /* Ignore storage quota errors */ }
}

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
let hintApplied = false;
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

/** An incomplete catalog (older core, proxy page) must become an error message: every chat page reads `providers` while rendering. */
async function fetchCatalog(): Promise<ModelCatalogResponse> {
  const data = await getClient().getModels() as Partial<ModelCatalogResponse> | null;
  if (!data?.current || !Array.isArray(data.providers)) throw new Error("Katalog model dari server tidak lengkap");
  return data as ModelCatalogResponse;
}

export function refreshModelCatalog(): Promise<void> {
  if (inFlight) return inFlight;
  inFlight = fetchCatalog()
    .then((data) => {
      loaded = true;
      setSnapshot({ catalog: data, error: null, loading: false });
      writePersistedSelection(data.current);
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
  hintApplied = false;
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
      const fresh = await fetchCatalog().catch(() => null);
      if (fresh) {
        loaded = true;
        setSnapshot({ catalog: fresh, loading: false });
        writePersistedSelection(fresh.current);
      } else {
        setSnapshot({ catalog: { ...snapshot.catalog, current: res.current } });
        writePersistedSelection(res.current);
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
      writePersistedSelection(res.catalog.current);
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
      writePersistedSelection(res.catalog.current);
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
    if (!loaded && !hintApplied) {
      hintApplied = true;
      const saved = readPersistedSelection();
      if (saved) setSnapshot({ catalog: { ...snapshot.catalog, current: saved } });
    }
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
