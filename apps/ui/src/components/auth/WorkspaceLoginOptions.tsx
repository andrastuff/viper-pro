"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { ViperIcon } from "@/components/ui/viper-icon";
import type { AuthLabels } from "@/lib/auth/labels";
import type { WorkspaceProvider } from "@/lib/auth/pro-auth";

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-4 shrink-0" aria-hidden="true">
      <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z" />
      <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
    </svg>
  );
}

function MicrosoftMark() {
  return (
    <svg viewBox="0 0 21 21" className="size-4 shrink-0" aria-hidden="true">
      <rect x="1" y="1" width="9" height="9" fill="#F25022" />
      <rect x="11" y="1" width="9" height="9" fill="#7FBA00" />
      <rect x="1" y="11" width="9" height="9" fill="#00A4EF" />
      <rect x="11" y="11" width="9" height="9" fill="#FFB900" />
    </svg>
  );
}

function DuluinMark() {
  return (
    <span aria-hidden className="flex size-4 shrink-0 items-center justify-center rounded-[5px] brand-gradient text-white">
      <ViperIcon size={11} />
    </span>
  );
}

export function WorkspaceLoginOptions({
  t,
  busyProvider,
  disabled,
  onSelect,
}: {
  readonly t: AuthLabels;
  readonly busyProvider: WorkspaceProvider | null;
  readonly disabled: boolean;
  readonly onSelect: (provider: WorkspaceProvider) => void;
}) {
  const options: readonly { readonly id: WorkspaceProvider; readonly label: string; readonly icon: React.ReactNode }[] = [
    { id: "google", label: t.workspaceGoogle, icon: <GoogleMark /> },
    { id: "microsoft", label: t.workspaceMicrosoft, icon: <MicrosoftMark /> },
    { id: "duluin", label: t.workspaceDuluin, icon: <DuluinMark /> },
  ];

  return (
    <div className="space-y-3 pt-1">
      <div className="relative flex items-center justify-center">
        <span aria-hidden className="absolute inset-x-0 h-px bg-border/70" />
        <span className="relative bg-card px-3 text-[11px] font-medium text-muted-foreground">
          {t.orContinueWith}
        </span>
      </div>
      <div className="grid gap-2">
        {options.map((option) => {
          const loading = busyProvider === option.id;
          return (
            <button
              key={option.id}
              type="button"
              disabled={disabled}
              onClick={() => onSelect(option.id)}
              className="flex h-10 w-full items-center justify-center gap-2.5 rounded-xl border border-border/80 bg-background/70 px-3.5 text-[13.5px] font-medium text-foreground shadow-2xs transition-all hover:bg-accent/70 hover:border-border active:scale-[0.99] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-60 cursor-pointer"
            >
              {loading ? <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden /> : option.icon}
              <span>{option.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
