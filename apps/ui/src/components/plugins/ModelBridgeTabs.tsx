"use client";

import { cn } from "@/lib/utils";

export type BridgeTab = "models" | "auth";

/** Quiet view switch (models vs. authorization) used by the Model Bridge dialogs. */
export function ModelBridgeTabs({ tab, setTab, modelsLabel, authLabel }: {
  readonly tab: BridgeTab; readonly setTab: (tab: BridgeTab) => void;
  readonly modelsLabel: string; readonly authLabel: string;
}) {
  const style = (active: boolean) => cn("-mb-px border-b-2 px-1 pb-2 text-[13px] font-medium transition-colors outline-none focus-visible:text-foreground",
    active ? "border-foreground text-foreground" : "border-transparent text-muted-foreground hover:text-foreground");
  return <div className="flex gap-4 border-b border-border/60">
    <button type="button" aria-pressed={tab === "models"} onClick={() => setTab("models")} className={style(tab === "models")}>{modelsLabel}</button>
    <button type="button" aria-pressed={tab === "auth"} onClick={() => setTab("auth")} className={style(tab === "auth")}>{authLabel}</button>
  </div>;
}
