"use client";

import * as React from "react";
import { Lock, ShieldCheck, Zap } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { usePrefs, type ApprovalMode } from "@/lib/prefs";
import { setApprovalMode } from "@/lib/auth/approval-mode";
import { Menu, MenuItem, MenuLabel } from "@/components/ui/menu";
import { cn } from "@/lib/utils";

const ICONS: Record<ApprovalMode, React.ReactNode> = {
  ask: <Lock className="text-amber-700 dark:text-amber-400" />,
  ask_risky: <ShieldCheck className="text-emerald-700 dark:text-emerald-400" />,
  always_allow: <Zap className="text-[var(--brand-viper)]" />,
};

/** Pill in composer: pick Strict, Standard or Full access. */
export function ApprovalModePicker({ disabled }: { readonly disabled?: boolean }) {
  const { t } = useI18n();
  const { approvalMode } = usePrefs();
  const modes: ApprovalMode[] = ["ask", "ask_risky", "always_allow"];
  const isAlways = approvalMode === "always_allow";
  const text: Record<ApprovalMode, readonly [string, string]> = {
    ask: [t.approval.modeAsk, t.approval.modeAskDesc],
    ask_risky: [t.approval.modeStandard, t.approval.modeStandardDesc],
    always_allow: [t.approval.modeAlwaysAllow, t.approval.modeAlwaysAllowDesc],
  };

  return (
    <Menu
      side="top"
      trigger={({ toggle, ref, ...aria }) => (
        <button
          ref={ref}
          type="button"
          onClick={toggle}
          disabled={disabled}
          aria-label={text[approvalMode][0]}
          title={text[approvalMode][1]}
          {...aria}
          className={cn(
            "flex h-8 items-center gap-1.5 rounded-[10px] px-2 text-[13px] whitespace-nowrap outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-75 [&_svg]:size-4",
            isAlways
              ? "bg-[var(--brand-viper)]/10 font-medium text-[var(--brand-viper)] hover:bg-[var(--brand-viper)]/15"
              : "font-medium text-foreground/80 hover:text-foreground",
          )}
        >
          {ICONS[approvalMode]}<span className={cn(!isAlways && "hidden @lg/toolbar:inline")}>{text[approvalMode][0]}</span>
        </button>
      )}
      className="w-72"
    >
      <MenuLabel>{t.approval.title}</MenuLabel>
      {modes.map((mode) => (
        <MenuItem
          key={mode}
          icon={ICONS[mode]}
          description={text[mode][1]}
          checked={mode === approvalMode}
          onSelect={() => void setApprovalMode(mode)}
        >
          {text[mode][0]}
        </MenuItem>
      ))}
    </Menu>
  );
}
