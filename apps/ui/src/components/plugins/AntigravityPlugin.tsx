"use client";

import * as React from "react";
import { Sparkles } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { antigravityApi, type AntigravityStatus } from "@/lib/plugins/antigravity-api";
import { useModelConfig } from "@/lib/chat/use-model-config";
import { useI18n } from "@/lib/i18n";
import { FormStatus } from "@/components/ui/form";
import {
  AntigravityConnectView,
  AntigravityModelsView,
  DEFAULT_ANTIGRAVITY_MODELS,
} from "./AntigravityConnectView";
import { antigravityCopy, type AntigravityCopy } from "./antigravity-labels";
import { ModelBridgeTabs } from "./ModelBridgeTabs";
import { BridgeCard } from "./ModelBridgeParts";

function connectError(code: string, id: boolean) {
  if (code === "LOCAL_ONLY") return id ? "Hubungkan dari browser pada mesin server Viper." : "Connect from a browser on the Viper server machine.";
  return id ? "Gagal menghubungkan. Pastikan Antigravity terpasang dan sudah login pada mesin server." : "Connection failed. Ensure Antigravity is installed and signed in on the server.";
}

function safeGoogleAuthUrl(value?: string) {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "accounts.google.com" && url.pathname === "/o/oauth2/v2/auth";
  } catch { return false; }
}

function notifyModelChanged() {
  window.dispatchEvent(new Event("viper:model-changed"));
}

function useAntigravityPolling(
  id: boolean,
  open: boolean,
  setStatus: React.Dispatch<React.SetStateAction<AntigravityStatus | null>>,
  setError: React.Dispatch<React.SetStateAction<string>>,
  setTab: React.Dispatch<React.SetStateAction<"models" | "auth">>,
) {
  const lastAttemptRef = React.useRef<string>("idle");
  const tabInitRef = React.useRef(false);

  React.useEffect(() => {
    if (!open) tabInitRef.current = false;
    let active = true;
    const refresh = async () => {
      const result = await antigravityApi.status();
      if (!active) return;
      if (!result.ok) {
        setError(id ? "Hanya owner yang dapat mengelola koneksi ini." : "Only the owner can manage this connection.");
        return;
      }
      setStatus(result.data);
      if (open && !tabInitRef.current) {
        tabInitRef.current = true;
        setTab(result.data.credentialSaved ? "models" : "auth");
      }
      const attempt = result.data.attempt ?? "idle";
      if (attempt === "connected" && lastAttemptRef.current !== "connected") {
        setTab("models");
        notifyModelChanged();
      }
      lastAttemptRef.current = attempt;
    };
    void refresh();
    const timer = open ? setInterval(() => void refresh(), 1500) : undefined;
    return () => { active = false; if (timer) clearInterval(timer); };
  }, [id, open, setError, setStatus, setTab]);
}

function useAntigravity(id: boolean, open: boolean) {
  const [status, setStatus] = React.useState<AntigravityStatus | null>(null);
  const [tab, setTab] = React.useState<"models" | "auth">("auth");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  useAntigravityPolling(id, open, setStatus, setError, setTab);

  const connectLocal = async () => {
    setBusy(true); setError("");
    const res = await antigravityApi.connect();
    if (res.ok) { setStatus(res.data); setTab("models"); notifyModelChanged(); }
    else setError(connectError(res.code, id));
    setBusy(false);
  };

  const disconnect = async () => {
    setBusy(true); setError("");
    const res = await antigravityApi.disconnect();
    if (res.ok) { setStatus(res.data); setTab("auth"); notifyModelChanged(); }
    else setError(connectError(res.code, id));
    setBusy(false);
  };

  const loginGoogle = async () => {
    const popup = window.open("about:blank", "_blank");
    if (!popup) return setError(id ? "Izinkan pop-up untuk login akun Google." : "Allow pop-ups to sign in with Google.");
    popup.opener = null;
    setBusy(true); setError("");
    const res = await antigravityApi.connectBrowser();
    if (res.ok && safeGoogleAuthUrl(res.data.url)) {
      popup.location.replace(res.data.url!);
      setStatus(cur => cur ? { ...cur, attempt: "waiting" } : { credentialSaved: false, attempt: "waiting" });
    } else {
      popup.close();
      setError(res.ok ? (id ? "Alamat login Google tidak valid." : "Invalid Google login URL.") : connectError(res.code, id));
    }
    setBusy(false);
  };

  return { status, tab, setTab, busy, error, setError, connectLocal, disconnect, loginGoogle };
}

function formatCardSubtitle(status: AntigravityStatus | null, labels: AntigravityCopy) {
  if (!status?.credentialSaved) return labels.subtitle;
  return status.email ? `${labels.cardActive} · ${status.email}` : labels.cardActive;
}

function findAntigravityModels(providers: ReturnType<typeof useModelConfig>["catalog"]["providers"]) {
  const provider = providers.find(p => p.id === "antigravity");
  if (provider && provider.models.length > 0) return provider.models;
  return DEFAULT_ANTIGRAVITY_MODELS;
}

function resolveViewData(
  catalog: ReturnType<typeof useModelConfig>["catalog"],
  status: AntigravityStatus | null,
  labels: AntigravityCopy,
) {
  const connected = Boolean(status?.credentialSaved);
  const subtitle = formatCardSubtitle(status, labels);
  const models = findAntigravityModels(catalog.providers);
  const activeModelId = catalog.current.provider === "antigravity" ? catalog.current.model : undefined;
  return { connected, subtitle, models, activeModelId };
}

export function AntigravityModal({ open, onClose, onConnected }: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onConnected?: () => void;
}) {
  const { locale } = useI18n();
  const id = locale === "id";
  const state = useAntigravity(id, open);
  const { catalog } = useModelConfig();
  const labels = antigravityCopy(id);
  const { models, activeModelId } = resolveViewData(catalog, state.status, labels);
  const prevConnected = React.useRef(false);
  React.useEffect(() => {
    const nowConnected = Boolean(state.status?.credentialSaved);
    if (nowConnected && !prevConnected.current && open) onConnected?.();
    prevConnected.current = nowConnected;
  }, [state.status?.credentialSaved, open, onConnected]);

  return (
    <AntigravityDialog open={open} onClose={onClose} state={state} models={models}
      activeModelId={activeModelId} labels={labels} />
  );
}

export function AntigravityPlugin() {
  const { locale } = useI18n();
  const id = locale === "id";
  const [open, setOpen] = React.useState(false);
  const state = useAntigravity(id, open);
  const { catalog } = useModelConfig();
  const labels = antigravityCopy(id);
  const { connected, subtitle, models, activeModelId } = resolveViewData(catalog, state.status, labels);

  const openModal = () => {
    if (state.status) state.setTab(state.status.credentialSaved ? "models" : "auth");
    setOpen(true);
  };

  return (
    <>
      <AntigravityCard onOpen={openModal} connected={connected} subtitle={subtitle} labels={labels} />
      <AntigravityDialog open={open} onClose={() => setOpen(false)} state={state} models={models}
        activeModelId={activeModelId} labels={labels} />
    </>
  );
}

function AntigravityCard({ onOpen, connected, subtitle, labels }: {
  readonly onOpen: () => void; readonly connected: boolean; readonly subtitle: string; readonly labels: AntigravityCopy;
}) {
  return (
    <BridgeCard icon={<Sparkles className="size-5 text-violet-500" />} name="Antigravity · Google AI"
      badge={connected ? { text: labels.active, tone: "ok" } : { text: labels.notConnected, tone: "idle" }}
      detail={subtitle} action={connected ? labels.manage : labels.connect} onOpen={onOpen} />
  );
}

function AntigravityDialog({ open, onClose, state, models, activeModelId, labels }: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly state: ReturnType<typeof useAntigravity>;
  readonly models: typeof DEFAULT_ANTIGRAVITY_MODELS;
  readonly activeModelId?: string;
  readonly labels: AntigravityCopy;
}) {
  const { status, tab, setTab, busy, error, connectLocal, disconnect, loginGoogle } = state;
  return (
    <Modal open={open} onClose={onClose} title="Antigravity (OAuth Bridge)" description={labels.description}
      closeLabel={labels.close} className="max-h-[calc(100dvh-2rem)] max-w-lg overflow-y-auto">
      <div className="space-y-5 pt-2">
        <ModelBridgeTabs tab={tab} setTab={setTab} modelsLabel={labels.tabModels(models.length)} authLabel={labels.tabAuth} />
        {error ? <FormStatus tone="error">{error}</FormStatus> : null}
        {tab === "models" && status ? (
          <AntigravityModelsView status={status} models={models} activeModelId={activeModelId} busy={busy} labels={labels}
            onDisconnect={() => void disconnect()} onSwitchToAuth={() => setTab("auth")} />
        ) : (
          <AntigravityConnectView status={status} busy={busy} labels={labels}
            onLoginGoogle={() => void loginGoogle()} onConnectLocal={() => void connectLocal()} />
        )}
      </div>
    </Modal>
  );
}
