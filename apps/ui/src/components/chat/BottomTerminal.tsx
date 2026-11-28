"use client";

import * as React from "react";
import {
  Terminal as TerminalIcon,
  AlertCircle,
  FileText,
  Radio,
  Plus,
  Trash2,
  Maximize2,
  Minimize2,
  X,
  ChevronDown,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { TerminalPanel } from "./tool-views/artifacts/TerminalPanel";
import { DiagnosticsPanel } from "./tool-views/artifacts/DiagnosticsPanel";

export type BottomTab = "problems" | "output" | "terminal" | "ports";

export interface BottomTerminalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly maximized: boolean;
  readonly onToggleMaximize: () => void;
}

export function BottomTerminal({ open, onClose, maximized, onToggleMaximize }: BottomTerminalProps) {
  const [activeTab, setActiveTab] = React.useState<BottomTab>("terminal");
  const [clearTrigger, setClearTrigger] = React.useState(0);
  const { locale } = useI18n();
  const isEn = locale === "en";

  if (!open) return null;

  return (
    <div
      role="region"
      aria-label={isEn ? "Bottom Terminal Panel" : "Panel Terminal Bawah"}
      className={cn(
        "flex w-full shrink-0 flex-col border-t border-[#333333] bg-[#181818] text-[#cccccc] z-20 shadow-2xl transition-[height] duration-150 font-mono select-text",
        maximized ? "h-[65vh] max-h-[85vh]" : "h-64 sm:h-72",
      )}
    >
      {/* VS Code / Cursor Authentic Top Tab Bar */}
      <div className="flex h-8 items-center justify-between border-b border-[#2d2d2d] bg-[#181818] px-2 text-[11.5px] select-none shrink-0">
        <div className="flex items-center space-x-1">
          <button
            type="button"
            onClick={() => setActiveTab("problems")}
            className={cn(
              "px-2.5 py-1 transition-colors uppercase tracking-wide text-[11px] font-medium border-b-2",
              activeTab === "problems"
                ? "border-[var(--brand-viper)] text-white"
                : "border-transparent text-[#969696] hover:text-[#e0e0e0]",
            )}
          >
            Problems
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("output")}
            className={cn(
              "px-2.5 py-1 transition-colors uppercase tracking-wide text-[11px] font-medium border-b-2",
              activeTab === "output"
                ? "border-[var(--brand-viper)] text-white"
                : "border-transparent text-[#969696] hover:text-[#e0e0e0]",
            )}
          >
            Output
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("terminal")}
            className={cn(
              "px-2.5 py-1 transition-colors uppercase tracking-wide text-[11px] font-medium border-b-2",
              activeTab === "terminal"
                ? "border-[var(--brand-viper)] text-white"
                : "border-transparent text-[#969696] hover:text-[#e0e0e0]",
            )}
          >
            Terminal
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("ports")}
            className={cn(
              "px-2.5 py-1 transition-colors uppercase tracking-wide text-[11px] font-medium border-b-2",
              activeTab === "ports"
                ? "border-[var(--brand-viper)] text-white"
                : "border-transparent text-[#969696] hover:text-[#e0e0e0]",
            )}
          >
            Ports
          </button>
        </div>

        {/* Right action controls */}
        <div className="flex items-center gap-1 text-[#969696]">
          {activeTab === "terminal" ? (
            <div className="flex items-center gap-1 mr-2 px-1.5 py-0.5 rounded bg-[#252526] text-[10.5px] text-[#cccccc] border border-[#333333]">
              <span className="size-1.5 rounded-full bg-emerald-400" />
              <span>1: zsh - viper-pro</span>
              <ChevronDown className="size-2.5 text-[#888888]" />
            </div>
          ) : null}

          {activeTab === "terminal" ? (
            <button
              type="button"
              onClick={() => setClearTrigger((c) => c + 1)}
              title={isEn ? "Clear terminal" : "Bersihkan terminal"}
              className="p-1 rounded hover:bg-[#333333] hover:text-white transition"
            >
              <Trash2 className="size-3.5" />
            </button>
          ) : null}

          <button
            type="button"
            onClick={onToggleMaximize}
            title={isEn ? (maximized ? "Restore panel size" : "Maximize panel size") : (maximized ? "Perkecil panel" : "Perbesar panel")}
            className="p-1 rounded hover:bg-[#333333] hover:text-white transition"
          >
            {maximized ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
          </button>

          <button
            type="button"
            onClick={onClose}
            title={isEn ? "Close panel (Esc)" : "Sembunyikan panel (Esc)"}
            className="p-1 rounded hover:bg-[#333333] hover:text-white transition"
          >
            <X className="size-3.5" />
          </button>
        </div>
      </div>

      {/* Tab Panels */}
      <div className="flex-1 min-h-0 overflow-hidden bg-[#181818]">
        {activeTab === "terminal" ? (
          <TerminalPanel
            onClose={onClose}
            isMaximized={maximized}
            onToggleMaximize={onToggleMaximize}
            hideHeaderBar
            clearTrigger={clearTrigger}
          />
        ) : activeTab === "problems" ? (
          <div className="h-full overflow-y-auto">
            <DiagnosticsPanel />
          </div>
        ) : activeTab === "output" ? (
          <OutputView />
        ) : (
          <PortsView />
        )}
      </div>
    </div>
  );
}

function OutputView() {
  return (
    <div className="h-full overflow-y-auto p-3 text-[11.5px] font-mono text-[#cccccc] leading-relaxed">
      <div className="text-[#888888] mb-2">[Viper Pro Services Log]</div>
      <div className="text-emerald-400">2026-11-28 core healthy on http://127.0.0.1:4400 (REST & Engine Host)</div>
      <div className="text-emerald-400">2026-11-28 ui healthy on http://127.0.0.1:3100 (Next.js Application)</div>
      <div className="text-sky-400">2026-11-28 whatsapp bridge ready on http://127.0.0.1:4789</div>
      <div className="text-[#888888] mt-2">All background workers and watchers active. Mode: development.</div>
    </div>
  );
}

function PortsView() {
  return (
    <div className="h-full overflow-y-auto p-3 text-[11.5px] font-mono">
      <table className="w-full text-left border-collapse">
        <thead>
          <tr className="border-b border-[#2d2d2d] text-[#888888] text-[10.5px]">
            <th className="py-1 px-2 font-medium">PORT</th>
            <th className="py-1 px-2 font-medium">SERVICE</th>
            <th className="py-1 px-2 font-medium">ADDRESS</th>
            <th className="py-1 px-2 font-medium">STATUS</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#222222] text-[#cccccc]">
          <tr>
            <td className="py-1.5 px-2 text-sky-400 font-semibold">4400</td>
            <td className="py-1.5 px-2">Viper Core Host</td>
            <td className="py-1.5 px-2 text-[#888888]">127.0.0.1:4400</td>
            <td className="py-1.5 px-2 text-emerald-400">Listening</td>
          </tr>
          <tr>
            <td className="py-1.5 px-2 text-sky-400 font-semibold">3100</td>
            <td className="py-1.5 px-2">Viper Web UI</td>
            <td className="py-1.5 px-2 text-[#888888]">127.0.0.1:3100</td>
            <td className="py-1.5 px-2 text-emerald-400">Listening</td>
          </tr>
          <tr>
            <td className="py-1.5 px-2 text-sky-400 font-semibold">4789</td>
            <td className="py-1.5 px-2">WhatsApp Bridge</td>
            <td className="py-1.5 px-2 text-[#888888]">127.0.0.1:4789</td>
            <td className="py-1.5 px-2 text-emerald-400">Listening</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
