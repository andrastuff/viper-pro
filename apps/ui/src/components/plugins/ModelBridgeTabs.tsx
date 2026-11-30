"use client";

import { cn } from "@/lib/utils";

export type BridgeTab = "models" | "auth";

export function ModelBridgeTabs({ tab, setTab, modelsLabel, authLabel }: {
  readonly tab: BridgeTab; readonly setTab: (tab: BridgeTab) => void;
  readonly modelsLabel: string; readonly authLabel: string;
}) {
  const style = (active: boolean) => cn("border-b-2 px-3 pb-2 transition-colors",
    active ? "border-[var(--brand-viper)] font-semibold text-[var(--brand-viper)]" : "border-transparent text-muted-foreground hover:text-foreground");
  return <div className="mb-4 flex border-b border-border/70 text-xs font-medium">
    <button type="button" onClick={() => setTab("models")} className={style(tab === "models")}>{modelsLabel}</button>
    <button type="button" onClick={() => setTab("auth")} className={style(tab === "auth")}>{authLabel}</button>
  </div>;
}
