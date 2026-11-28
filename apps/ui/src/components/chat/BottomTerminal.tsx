"use client";

import * as React from "react";
import { TerminalPanel } from "./tool-views/artifacts/TerminalPanel";
import { cn } from "@/lib/utils";

export interface BottomTerminalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly maximized: boolean;
  readonly onToggleMaximize: () => void;
}

export function BottomTerminal({ open, onClose, maximized, onToggleMaximize }: BottomTerminalProps) {
  if (!open) return null;

  return (
    <div
      role="region"
      aria-label="Panel Terminal Bawah"
      className={cn(
        "flex w-full shrink-0 flex-col border-t border-border/80 bg-zinc-950 z-20 shadow-2xl transition-[height] duration-200 animate-in slide-in-from-bottom-2",
        maximized ? "h-[65vh] max-h-[85vh]" : "h-64 sm:h-72",
      )}
    >
      <div className="flex-1 min-h-0 overflow-hidden">
        <TerminalPanel
          onClose={onClose}
          isMaximized={maximized}
          onToggleMaximize={onToggleMaximize}
        />
      </div>
    </div>
  );
}
