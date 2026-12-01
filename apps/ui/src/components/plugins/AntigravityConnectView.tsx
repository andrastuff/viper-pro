"use client";

import * as React from "react";
import { ExternalLink, Loader2, TriangleAlert, Unplug, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { dangerGhostClass, FormFooter, FormGroup, FormGroups, FormStatus } from "@/components/ui/form";
import type { AntigravityStatus } from "@/lib/plugins/antigravity-api";
import type { ModelInfo, QuotaStatus } from "@/lib/viper/types";
import type { AntigravityCopy } from "./antigravity-labels";
import { BridgeBadge, BridgeModelList, BridgeModelRow, BridgeNote, StepHeading } from "./ModelBridgeParts";

export const DEFAULT_ANTIGRAVITY_MODELS: readonly ModelInfo[] = [
  {
    id: "gemini-4-hydrogen-sonar",
    name: "Gemini 4 Hydrogen",
    badge: "New",
    description: "Model flagship terbaru Antigravity (High) — teruji dengan tool calling",
  },
  {
    id: "gemini-3.8-flash-tiered",
    name: "Gemini 3.8 Flash",
    badge: "Leaving Soon",
    description: "Model cepat & seimbang Antigravity (Medium) — teruji dengan tool calling",
  },
];

function QuotaPill({ quota, label }: { readonly quota?: QuotaStatus; readonly label: string }) {
  if (quota?.remainingPercent === undefined) return null;
  const pct = Math.max(0, Math.min(100, Math.round(quota.remainingPercent)));
  return <BridgeBadge tone={pct <= 15 ? "warn" : "ok"}>{label} {pct}%</BridgeBadge>;
}

function ModelsStatus({ status, labels, onSwitchToAuth }: {
  readonly status: AntigravityStatus;
  readonly labels: AntigravityCopy;
  readonly onSwitchToAuth: () => void;
}) {
  if (!status.credentialSaved) {
    return (
      <BridgeNote tone="warn" title={labels.idleBannerTitle} action={
        <Button type="button" size="sm" variant="outline" onClick={onSwitchToAuth}>{labels.goConnect}</Button>}>
        {labels.idleBannerDesc}
      </BridgeNote>
    );
  }
  return (
    <FormStatus tone="ok">
      <span className="block font-medium">{status.email ? labels.activeBannerAs(status.email) : labels.activeBannerTitle}</span>
      <span className="mt-0.5 block text-xs opacity-90">{labels.activeBannerDesc}</span>
    </FormStatus>
  );
}

export function AntigravityModelsView({ status, models, activeModelId, busy, labels, onDisconnect, onSwitchToAuth }: {
  readonly status: AntigravityStatus;
  readonly models: readonly ModelInfo[];
  readonly activeModelId?: string;
  readonly busy: boolean;
  readonly labels: AntigravityCopy;
  readonly onDisconnect: () => void;
  readonly onSwitchToAuth: () => void;
}) {
  const connected = Boolean(status.credentialSaved);
  return (
    <div className="space-y-5">
      <FormGroups>
        <FormGroup>
          <ModelsStatus status={status} labels={labels} onSwitchToAuth={onSwitchToAuth} />
          <p className="text-xs text-muted-foreground">{labels.chooseInChat}</p>
        </FormGroup>
        <FormGroup>
          <BridgeModelList>
            {models.map((m) => (
              <BridgeModelRow key={m.id} name={m.name} description={m.description} badge={m.badge}
                extra={<QuotaPill quota={m.quota} label={labels.quotaLabel} />}
                activeLabel={connected && activeModelId === m.id ? labels.activeInChat : undefined} />
            ))}
          </BridgeModelList>
        </FormGroup>
      </FormGroups>
      {connected ? (
        <FormFooter start={
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onDisconnect} className={dangerGhostClass}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Unplug className="size-3.5" />}
            {labels.disconnect}
          </Button>}>
          <span className="truncate text-xs text-muted-foreground">{status.email ?? labels.sourceEncrypted}</span>
          <Button type="button" size="sm" variant="outline" onClick={onSwitchToAuth}>{labels.switchAccountShort}</Button>
        </FormFooter>
      ) : null}
    </div>
  );
}

function AttemptNotice({ attempt, labels }: { readonly attempt?: AntigravityStatus["attempt"]; readonly labels: AntigravityCopy }) {
  if (attempt === "waiting") {
    return (
      <p role="status" className="flex items-center gap-2 text-[13px] text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> {labels.waiting}
      </p>
    );
  }
  if (attempt === "failed") return <FormStatus tone="error">{labels.failed}</FormStatus>;
  return null;
}

export function AntigravityConnectView({ status, busy, labels, onLoginGoogle, onConnectLocal }: {
  readonly status: AntigravityStatus | null;
  readonly busy: boolean;
  readonly labels: AntigravityCopy;
  readonly onLoginGoogle: () => void;
  readonly onConnectLocal: () => void;
}) {
  const connected = Boolean(status?.credentialSaved);
  return (
    <FormGroups>
      <FormGroup>
        <BridgeNote tone="warn" icon={<TriangleAlert />}>{labels.warning}</BridgeNote>
        <StepHeading title={connected ? labels.oauthCardSwitchTitle : labels.oauthCardTitle}>{labels.oauthCardDesc}</StepHeading>
        <AttemptNotice attempt={status?.attempt} labels={labels} />
        <div className="flex justify-end">
          <Button type="button" size="sm" disabled={busy || !status} onClick={onLoginGoogle}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <ExternalLink className="size-3.5" />}
            {connected ? labels.switchGoogle : labels.loginGoogle}
          </Button>
        </div>
      </FormGroup>
      <FormGroup>
        <div className="flex items-center justify-between gap-3">
          <StepHeading title={labels.localCardTitle}>{labels.localCardDesc}</StepHeading>
          <Button type="button" size="sm" variant="outline" disabled={busy || !status} onClick={onConnectLocal} className="shrink-0">
            <Zap className="size-3.5" /> {labels.connect}
          </Button>
        </div>
      </FormGroup>
    </FormGroups>
  );
}
