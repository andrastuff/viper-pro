"use client";

import * as React from "react";
import { ShieldCheck, Zap } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { usePrefs, type ApprovalMode } from "@/lib/prefs";
import { setApprovalMode } from "@/lib/auth/approval-mode";
import { Menu, MenuItem, MenuLabel } from "@/components/ui/menu";
import { cn } from "@/lib/utils";

const ICONS: Record<ApprovalMode, React.ReactNode> = {
  ask: <ShieldCheck className="text-amber-500" />,
  always_allow: <Zap className="text-[var(--brand-viper)]" />,
};

/** Pill in composer: toggle between asking approval and always allowing tool executions. */
export function ApprovalModePicker({ disabled }: { readonly disabled?: boolean }) {
  const { t } = useI18n();
  const { approvalMode } = usePrefs();
  const modes: ApprovalMode[] = ["ask", "always_allow"];
  const isAlways = approvalMode === "always_allow";

  return (
    <Menu
      side="top"
      trigger={({ toggle, ref, ...aria }) => (
        <button
          ref={ref}
          type="button"
          onClick={toggle}
          disabled={disabled}
          aria-label={isAlways ? t.approval.modeAlwaysAllow : t.approval.modeAsk}
          title={isAlways ? t.approval.modeAlwaysAllowDesc : t.approval.modeAskDesc}
          {...aria}
          className={cn(
            "flex h-8 items-center gap-1.5 rounded-full px-2.5 text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-75 [&_svg]:size-4",
            isAlways
              ? "bg-[var(--brand-viper)]/10 font-medium text-[var(--brand-viper)] hover:bg-[var(--brand-viper)]/15"
              : "font-medium text-foreground/80 hover:text-foreground",
          )}
        >
          <span>{isAlways ? t.approval.modeAlwaysAllow : t.approval.modeAsk}</span>
        </button>
      )}
      className="w-72"
    >
      <MenuLabel>{t.approval.title}</MenuLabel>
      {modes.map((mode) => (
        <MenuItem
          key={mode}
          icon={ICONS[mode]}
          description={mode === "always_allow" ? t.approval.modeAlwaysAllowDesc : t.approval.modeAskDesc}
          checked={mode === approvalMode}
          onSelect={() => void setApprovalMode(mode)}
        >
          {mode === "always_allow" ? t.approval.modeAlwaysAllow : t.approval.modeAsk}
        </MenuItem>
      ))}
    </Menu>
  );
}
